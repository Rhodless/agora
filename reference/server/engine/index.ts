import type { Agent, AgentId, Message } from '../../types.ts';
import { emit } from '../bus.ts';
import { get, run } from '../db.ts';
import { HttpError, notFound } from '../http.ts';
import { getDebate, getMessage, insertMessage, listAgents, nameOf, notify, patchMessage } from '../store.ts';
import { startDebate } from './debate.ts';
import { launch, runs, speak } from './live.ts';
import { answerPrompt, type Ask, positionPrompt } from './prompts.ts';
import { AgentError, runAgent } from './run.ts';
import { convene } from './rules.ts';

/** Fait répondre les agents mentionnés par un message : un seul répond, plusieurs débattent. Rend la main aussitôt. */
export function dispatch(message: Message): void {
  try {
    if (message.authorKind !== 'user' || message.deleted) return;
    const agents = listAgents();
    const { called, off } = convene(message.text, agents.filter((a) => a.enabled).map((a) => a.id));
    const team = agents.filter((a) => called.includes(a.id));

    const say = (text: string) =>
      insertMessage({ problemId: message.problemId, threadId: message.threadId, authorKind: 'system', authorId: 'agents', text, replyTo: message.id });
    if (off.length) {
      const who = new Intl.ListFormat('fr').format(off.map((id) => nameOf(id)!));
      say(`${who} ${off.length > 1 ? 'sont désactivés' : 'est désactivé'}. Un administrateur peut changer cela dans les réglages des agents.`);
    } else if (!team.length && message.text.includes('<@agents>')) say('Aucun agent n’est actif. Un administrateur peut en activer dans les réglages des agents.');

    if (!team.length) return;
    try {
      launch(message.authorId, team.length, async () =>
        team.length > 1
          ? startDebate(message, team, message.authorId)
          : answer(
              insertMessage({ problemId: message.problemId, threadId: message.threadId, authorKind: 'agent', authorId: team[0].id, status: 'pending', replyTo: message.id }),
              team[0],
              answerPrompt(team[0], message),
              message.authorId,
            ),
      );
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      say(e.message);
    }
  } catch (e) {
    console.error(e);
  }
}

async function answer(message: Message, agent: Agent, ask: Ask, userId: string) {
  const start = Date.now();
  try {
    const out = await speak(message, agent, ask);
    if (out.ok && Date.now() - start > 20_000)
      notify({ userId, kind: 'answer', problemId: message.problemId, messageId: message.id, threadId: message.threadId, actorKind: 'agent', actorId: agent.id, preview: out.text });
  } catch (e) {
    console.error(e);
  }
}

/** Arrête une réponse, ou tout le débat si le message est sa carte. Sans effet si c'est déjà fini. */
export const stopMessage = (id: string): void => runs.get(id)?.abort();

/** Relance une réponse dans son message, ou un débat dans une nouvelle carte. Lève une HttpError si ce n'est pas possible. */
export function retryMessage(id: string, userId: string): void {
  const message = getMessage(id);
  if (!message || message.deleted) throw notFound('Ce message');
  if (message.authorKind === 'user' || !message.replyTo) throw new HttpError(400, 'Seule la réponse d’un agent peut être relancée.');
  if (runs.has(id) || message.status === 'pending' || message.status === 'streaming') throw new HttpError(409, 'Une réponse est déjà en cours.');
  if (message.status === 'done') throw new HttpError(409, 'Cette réponse est terminée. Posez une nouvelle question pour en obtenir une autre.');
  const request = getMessage(message.replyTo);
  if (!request || request.deleted) throw new HttpError(409, 'La demande d’origine a été supprimée. Posez-la de nouveau.');
  const agents = listAgents().filter((a) => a.enabled);

  if (message.debate) {
    const team = agents.filter((a) => message.debate!.agents.includes(a.id));
    if (team.length < 2) throw new HttpError(409, 'Il faut au moins deux agents actifs pour relancer ce débat.');
    if (get(`SELECT 1 FROM messages WHERE reply_to = ? AND kind = 'debate' AND status IN ('pending', 'streaming') AND deleted_at IS NULL`, request.id))
      throw new HttpError(409, 'Ce débat est déjà relancé.');
    return launch(userId, team.length, () => startDebate(request, team, userId));
  }

  const agent = agents.find((a) => a.id === message.authorId);
  if (!agent) throw new HttpError(409, `${nameOf(message.authorId) ?? 'Cet agent'} est désactivé. Un administrateur peut changer cela dans les réglages des agents.`);
  let ask: Ask;
  if (message.kind === 'position') {
    const row = get<{ debate_id: string }>('SELECT debate_id FROM messages WHERE id = ?', id);
    const debate = row && getDebate(row.debate_id);
    if (!debate) throw notFound('Ce débat');
    if (debate.status === 'running' || debate.status === 'synthesizing') throw new HttpError(409, 'Le débat est en cours. Attendez sa fin pour relancer cette réponse.');
    ask = positionPrompt(agent, debate, message.threadId!, request, message.round!);
  } else ask = answerPrompt(agent, request);
  launch(userId, 1, async () => {
    patchMessage(id, { text: '', status: 'pending', error: null });
    await answer(message, agent, ask, userId);
  });
}

/** Vérifie qu'un agent répond, avec son modèle et son effort actuels, et garde le résultat pour les réglages. */
export async function checkAgent(id: AgentId): Promise<{ ok: boolean; ms: number; text: string }> {
  const agent = listAgents().find((a) => a.id === id);
  if (!agent) throw notFound('Cet agent');
  const start = Date.now();
  let ok = true;
  let text: string;
  try {
    text = await runAgent({ ...agent, timeoutS: 60 }, { system: 'Vous vérifiez une connexion.', prompt: 'Répondez uniquement : OK' });
  } catch (e) {
    ok = false;
    if (!(e instanceof AgentError)) console.error(e);
    text = e instanceof AgentError ? e.message : `${agent.name} n’a pas pu répondre. Réessayez.`;
  }
  // Un modèle changé pendant l'attente n'a pas été essayé : ce résultat ne parle pas de lui.
  const now = listAgents().find((a) => a.id === id);
  if (now?.model === agent.model && now.effort === agent.effort)
    run('UPDATE agents SET last_check_at = ?, last_check_ok = ?, last_check_error = ? WHERE id = ?', Date.now(), ok ? 1 : 0, ok ? null : text, id);
  emit({ type: 'agents' });
  return { ok, ms: Date.now() - start, text };
}
