import type { z } from 'zod';
import { all, run } from '@/lib/server/db';
import { stopMessage } from '@/lib/server/engine';
import { HttpError, route } from '@/lib/server/http';
import { getProblem, notify, touchProblem } from '@/lib/server/store';
import { problemPatch, refuseStale, requireActiveUser, requireProblem } from '../shared';

type P = { id: string };

export const GET = route<P>({}, ({ user, params }) => requireProblem(params.id, user.id));

export const PATCH = route<P, z.infer<typeof problemPatch>>({ body: problemPatch }, ({ user, params: { id }, body }) => {
  const before = requireProblem(id, user.id);
  refuseStale(before, body);
  const next = { ...before, ...body };
  const newOwner = next.ownerId !== before.ownerId ? next.ownerId : null;
  if (newOwner) requireActiveUser(newOwner);
  const decidedAt = next.status === 'decide' ? (before.decidedAt ?? Date.now()) : null;
  run(
    'UPDATE problems SET title = ?, icon = ?, status = ?, priority = ?, tags = ?, owner_id = ?, decision = ?, decided_at = ? WHERE id = ?',
    next.title, next.icon, next.status, next.priority, JSON.stringify(next.tags), next.ownerId, next.decision, decidedAt, id,
  );
  if (newOwner) notify({ userId: newOwner, kind: 'assigned', problemId: id, actorKind: 'user', actorId: user.id, preview: next.title });
  touchProblem(id);
  return getProblem(id, user.id);
});

/** Archive : la page quitte les listes, rien n'est effacé de la base. */
export const DELETE = route<P>({}, ({ user, params: { id } }) => {
  const problem = requireProblem(id);
  if (problem.createdBy !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'Seuls l’auteur du problème et un administrateur peuvent l’archiver.');
  }
  run('UPDATE problems SET archived_at = ? WHERE id = ?', Date.now(), id);
  // Les cartes de débat d'abord : arrêter le débat arrête ses prises de parole.
  const running = all<{ id: string }>(
    `SELECT id FROM messages WHERE problem_id = ? AND status IN ('pending', 'streaming') ORDER BY kind = 'debate' DESC`,
    id,
  );
  for (const m of running) stopMessage(m.id);
  touchProblem(id);
});
