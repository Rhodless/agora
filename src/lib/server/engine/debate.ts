import type { Agent, AgentId, Consensus, Debate, DebateStatus, Message } from '../../types.ts';
import { get, newId, run } from '../db.ts';
import { emitMessage, getDebate, getSettings, insertMessage, listAgents, notify, patchMessage, touchProblem } from '../store.ts';
import { present, runs, speak } from './live.ts';
import { lastWords, positionPrompt, question, synthesisPrompt } from './prompts.ts';
import { AgentError, runAgent, Stopped } from './run.ts';
import { parseConsensus } from './rules.ts';

/** Change le débat ; l'appelant rediffuse la carte. */
function update(id: string, patch: { round?: number; status?: DebateStatus; synthesizer?: AgentId; consensus?: Consensus; error?: string }) {
  const over = patch.status && !['running', 'synthesizing'].includes(patch.status);
  run(
    `UPDATE debates SET round = coalesce(?, round), status = coalesce(?, status), synthesizer = coalesce(?, synthesizer),
       consensus = coalesce(?, consensus), error = coalesce(?, error), ended_at = coalesce(?, ended_at) WHERE id = ?`,
    patch.round ?? null,
    patch.status ?? null,
    patch.synthesizer ?? null,
    patch.consensus ? JSON.stringify(patch.consensus) : null,
    patch.error ?? null,
    over ? Date.now() : null,
    id,
  );
}

function moveProblem(id: string, from: string[], to: string) {
  const moved = run(`UPDATE problems SET status = ? WHERE id = ? AND status IN (${from.map(() => '?').join(', ')})`, to, id, ...from).changes > 0;
  if (moved) touchProblem(id);
}

/** Après la fin d'un débat : tant qu'un autre continue, le problème reste « En débat ». */
function settle({ problemId, createdAt }: Debate) {
  if (get(`SELECT 1 FROM debates WHERE problem_id = ? AND status IN ('running', 'synthesizing')`, problemId)) return;
  // Un débat voisin a pu aboutir pendant celui-ci, même si celui-ci a été arrêté ou a échoué.
  if (get(`SELECT 1 FROM debates WHERE problem_id = ? AND status = 'done' AND ended_at >= ?`, problemId, createdAt)) moveProblem(problemId, ['ouvert', 'debat'], 'a_trancher');
  else moveProblem(problemId, ['debat'], 'ouvert');
}

/** Ouvre un débat là où la demande a été faite : une carte, et les prises de parole dans son fil (ou dans le fil courant). La carte existe dès le retour ; la promesse finit avec le débat. */
export async function startDebate(request: Message, team: Agent[], startedBy: string): Promise<void> {
  const { debateRounds, synthesizer } = getSettings();
  const id = newId();
  run(
    `INSERT INTO debates (id, problem_id, message_id, question, agents, rounds, synthesizer, started_by, created_at) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?)`,
    id,
    request.problemId,
    question(request),
    JSON.stringify(team.map((a) => a.id)),
    Math.min(6, Math.max(1, Math.round(debateRounds) || 1)),
    synthesizer,
    startedBy,
    Date.now(),
  );
  const card = insertMessage({
    problemId: request.problemId,
    threadId: request.threadId,
    authorKind: 'system',
    authorId: 'agents',
    kind: 'debate',
    status: 'streaming',
    debateId: id,
    replyTo: request.id,
  });
  run('UPDATE debates SET message_id = ? WHERE id = ?', card.id, id);
  await conduct(getDebate(id)!, card, request, team);
}

async function conduct(debate: Debate, card: Message, request: Message, team: Agent[]): Promise<void> {
  const { id, problemId } = debate;
  const threadId = card.threadId ?? card.id;
  const control = new AbortController();
  const { signal } = control;
  runs.set(card.id, control);
  moveProblem(problemId, ['ouvert'], 'debat');
  const checkpoint = () => {
    if (signal.aborted || !present(card.id)) throw new Stopped();
  };

  try {
    let alive = team;
    const speakers = new Set<AgentId>();
    for (let round = 1; round <= debate.rounds; round++) {
      update(id, { round });
      emitMessage(card.id);
      const outcomes = await Promise.all(
        alive.map((agent) =>
          speak(
            insertMessage({ problemId, threadId, authorKind: 'agent', authorId: agent.id, kind: 'position', status: 'pending', round, debateId: id, replyTo: request.id }),
            agent,
            positionPrompt(agent, debate, threadId, request, round),
            signal,
          ),
        ),
      );
      checkpoint();
      alive = alive.filter((agent, i) => outcomes[i].ok && speakers.add(agent.id));
      if (!speakers.size) throw new AgentError(outcomes.flatMap((o) => (o.ok ? [] : [o.error])).join(' '));
      if (alive.length < 2) break; // Plus personne à qui répondre : on rend compte de ce qui a été dit.
    }

    const consensus = await synthesize(debate, card, request, alive, team.filter((a) => speakers.has(a.id)).map((a) => a.id), signal);
    checkpoint();
    update(id, { status: 'done', consensus });
    patchMessage(card.id, { status: 'done', text: consensus.headline });
    settle(debate);
    notify({ userId: debate.startedBy, kind: 'debate', problemId, messageId: card.id, threadId: card.threadId, actorKind: 'system', actorId: 'agents', preview: consensus.headline });
  } catch (e) {
    const stopped = e instanceof Stopped;
    if (!stopped && !(e instanceof AgentError)) console.error(e);
    const error = e instanceof AgentError ? `Aucun agent n’a pu répondre. ${e.message}` : 'Le débat s’est interrompu. Relancez-le.';
    update(id, stopped ? { status: 'stopped' } : { status: 'error', error });
    if (present(card.id)) patchMessage(card.id, stopped ? { status: 'stopped' } : { status: 'error', error });
    settle(debate);
  } finally {
    runs.delete(card.id);
  }
}

/** Fait rédiger le consensus : deux essais par le greffier, deux par un autre agent, puis les positions finales telles quelles. */
async function synthesize(debate: Debate, card: Message, request: Message, alive: Agent[], speakers: AgentId[], signal: AbortSignal): Promise<Consensus> {
  const threadId = card.threadId ?? card.id;
  const preferred = getSettings().synthesizer;
  // Le greffier choisi dans les réglages peut être extérieur au débat ; il est écarté s'il vient d'y échouer.
  const clerk = debate.agents.includes(preferred) ? alive.find((a) => a.id === preferred) : listAgents().find((a) => a.id === preferred && a.enabled);
  const clerks = [...(clerk ? [clerk] : []), ...alive.filter((a) => a.id !== clerk?.id)];

  for (const agent of clerks.slice(0, 2)) {
    update(debate.id, { status: 'synthesizing', synthesizer: agent.id });
    emitMessage(card.id);
    let mistake: { answer: string; error: string } | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      let answer: string;
      try {
        answer = await runAgent(agent, synthesisPrompt(agent, debate, threadId, request, speakers, mistake), { signal });
      } catch (e) {
        if (e instanceof AgentError) break; // Il ne répond plus : au suivant.
        throw e;
      }
      try {
        return parseConsensus(answer, speakers);
      } catch (e) {
        mistake = { answer, error: (e as Error).message };
        console.error(`[agora] consensus de ${agent.id} refusé :`, mistake.error);
      }
    }
  }
  return {
    outcome: 'desaccord',
    headline: 'Le consensus n’a pas pu être rédigé. Voici la dernière position de chaque agent.',
    text: lastWords(debate, speakers),
    disagreements: [],
    solutions: [],
  };
}
