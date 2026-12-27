import { z } from 'zod';
import { get, newId, run, tx } from '@/lib/server/db';
import { HttpError, notFound, route } from '@/lib/server/http';
import { emitMessage, getDebate, touchProblem } from '@/lib/server/store';
import { requireMessage, requireSolution } from '../../../problems/shared';

const input = z.object({ index: z.int('Solution invalide.').min(0, 'Solution invalide.') });

/** Fait entrer dans la page une solution proposée par un débat, avec les votes des agents. */
export const POST = route<{ id: string }, z.infer<typeof input>>({ body: input }, ({ params, body: { index } }) => {
  const { id, created } = tx(() => {
    const debate = getDebate(params.id);
    if (!debate) throw notFound('Ce débat');
    requireMessage(debate.messageId);
    if (debate.status !== 'done' || !debate.consensus) throw new HttpError(409, 'Ce débat n’a pas encore de consensus.');
    const proposal = debate.consensus.solutions[index];
    if (!proposal) throw new HttpError(404, 'Cette solution ne fait pas partie du débat.');
    if (proposal.adoptedId && get('SELECT 1 FROM solutions WHERE id = ?', proposal.adoptedId)) return { id: proposal.adoptedId, created: null };

    const id = newId();
    const now = Date.now();
    const { n } = get<{ n: number }>('SELECT coalesce(max(position), -1) + 1 AS n FROM solutions WHERE problem_id = ?', debate.problemId)!;
    run(
      `INSERT INTO solutions (id, problem_id, title, summary, pros, cons, compromise, status, author_kind, author_id, debate_id, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'agent', ?, ?, ?, ?, ?)`,
      id, debate.problemId, proposal.title, proposal.summary, JSON.stringify(proposal.pros), JSON.stringify(proposal.cons), proposal.compromise,
      proposal.compromise.trim() ? 'compromis' : 'proposee', debate.synthesizer, debate.id, n, now, now,
    );
    for (const v of proposal.votes) {
      run(
        `INSERT INTO votes (solution_id, voter_kind, voter_id, value, comment, created_at) VALUES (?, 'agent', ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        id, v.agent, v.value, v.comment, now,
      );
    }
    proposal.adoptedId = id;
    run('UPDATE debates SET consensus = ? WHERE id = ?', JSON.stringify(debate.consensus), debate.id);
    return { id, created: debate };
  });
  if (created) {
    emitMessage(created.messageId);
    touchProblem(created.problemId);
  }
  return requireSolution(id);
});
