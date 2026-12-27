import type { z } from 'zod';
import { run, tx } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';
import { emitMessage, getDebate, touchProblem } from '@/lib/server/store';
import { refuseStale, reorderSolutions, requireSolution, solutionPatch, syncDecision } from '../../problems/shared';

type P = { id: string };

export const PATCH = route<P, z.infer<typeof solutionPatch>>({ body: solutionPatch }, ({ params: { id }, body }) => {
  const before = requireSolution(id);
  refuseStale(before, body);
  const { position, ...fields } = body;
  const next = { ...before, ...fields };
  tx(() => {
    run(
      'UPDATE solutions SET title = ?, summary = ?, pros = ?, cons = ?, compromise = ?, status = ?, updated_at = ? WHERE id = ?',
      next.title, next.summary, JSON.stringify(next.pros), JSON.stringify(next.cons), next.compromise, next.status, Date.now(), id,
    );
    if (position !== undefined) reorderSolutions(before.problemId, id, position);
    syncDecision(before.problemId, before.status === 'retenue', next.status === 'retenue');
  });
  touchProblem(before.problemId);
  return requireSolution(id);
});

export const DELETE = route<P>({}, ({ user, params: { id } }) => {
  const solution = requireSolution(id);
  if (solution.authorKind === 'user' && solution.authorId !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'Seuls l’auteur de la solution et un administrateur peuvent la supprimer.');
  }
  const debate = solution.debateId ? getDebate(solution.debateId) : null;
  const proposal = debate?.consensus?.solutions.find((s) => s.adoptedId === id);
  tx(() => {
    run('DELETE FROM solutions WHERE id = ?', id);
    reorderSolutions(solution.problemId);
    syncDecision(solution.problemId, solution.status === 'retenue', false);
    // La carte du débat propose à nouveau d'ajouter la solution.
    if (debate && proposal) {
      proposal.adoptedId = null;
      run('UPDATE debates SET consensus = ? WHERE id = ?', JSON.stringify(debate.consensus), debate.id);
    }
  });
  if (debate && proposal) emitMessage(debate.messageId);
  touchProblem(solution.problemId);
});
