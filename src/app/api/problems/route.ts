import { get, newId, run, tx } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import { getProblem, listProblems, notify, touchProblem } from '@/lib/server/store';
import { problemInput, requireActiveUser } from './shared';

export const GET = route({}, ({ user }) => listProblems(user.id));

export const POST = route({ body: problemInput.nullable() }, ({ user, body }) => {
  const { title = '', icon = '', status = 'ouvert', priority = 'moyenne', tags = [], ownerId = null, decision = '' } = body ?? {};
  if (ownerId) requireActiveUser(ownerId);
  const id = newId();
  const now = Date.now();
  tx(() => {
    // Les problèmes archivés gardent leur numéro : il n'est jamais réattribué.
    const { n } = get<{ n: number }>('SELECT coalesce(max(number), 0) + 1 AS n FROM problems')!;
    run(
      `INSERT INTO problems (id, number, title, icon, status, priority, tags, owner_id, decision, decided_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, n, title, icon, status, priority, JSON.stringify(tags), ownerId, decision, status === 'decide' ? now : null, user.id, now, now,
    );
  });
  if (ownerId) notify({ userId: ownerId, kind: 'assigned', problemId: id, actorKind: 'user', actorId: user.id, preview: title });
  touchProblem(id);
  return getProblem(id, user.id);
});
