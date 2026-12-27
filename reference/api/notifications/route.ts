import { z } from 'zod';
import { emit } from '@/lib/server/bus';
import { all, run } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import type { Notification } from '@/lib/types';

const body = z.object({ ids: z.array(z.string('Notification inconnue.'), 'Notification inconnue.').max(500, 'Trop de notifications à la fois.').optional() });

export const GET = route({}, ({ user }) =>
  all<Notification>(
    `SELECT n.id, n.kind, n.problem_id AS problemId, p.title AS problemTitle, p.icon AS problemIcon, n.message_id AS messageId,
       n.thread_id AS threadId, n.actor_kind AS actorKind, n.actor_id AS actorId, n.preview, n.created_at AS createdAt, n.read_at AS readAt
     FROM notifications n JOIN problems p ON p.id = n.problem_id
     WHERE n.user_id = ? AND p.archived_at IS NULL ORDER BY n.created_at DESC, n.rowid DESC LIMIT 100`,
    user.id,
  ),
);

export const PATCH = route({ body }, ({ user, body }) => {
  const ids = body.ids ? JSON.stringify(body.ids) : null;
  const { changes } = run(
    'UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL AND (? IS NULL OR id IN (SELECT value FROM json_each(?)))',
    Date.now(),
    user.id,
    ids,
    ids,
  );
  // Met à jour le compteur dans les autres onglets de la même personne.
  if (changes) emit({ type: 'notification', userId: user.id });
});
