import { z } from 'zod';
import { revokeSessions, toUser, type UserRow } from '@/lib/server/auth';
import { emit } from '@/lib/server/bus';
import { get, run, tx } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';
import { ADMIN_EMAIL } from '@/lib/types';
import { targetUser } from '../target';

type Params = { id: string };

const body = z.object({
  name: z.string('Indiquez un nom.').trim().min(1, 'Indiquez un nom.').max(80, 'Ce nom est trop long.').optional(),
  role: z.enum(['admin', 'member'], 'Ce rôle n’existe pas.').optional(),
  status: z.enum(['active', 'disabled'], 'Ce statut n’existe pas.').optional(),
});

export const PATCH = route<Params, z.infer<typeof body>>({ admin: true, body }, ({ params, body, user }) => {
  const target = targetUser(params.id, user);
  if (body.role === 'member' || body.status === 'disabled') {
    if (target.email === ADMIN_EMAIL) throw new HttpError(403, `${ADMIN_EMAIL} reste toujours administrateur et actif.`);
    if (target.id === user.id) throw new HttpError(403, 'Vous ne pouvez pas retirer vos propres droits. Demandez à un autre administrateur.');
  }
  // Un compte sans mot de passe ne peut pas se connecter : le réactiver le remet en attente de son lien.
  const status = body.status === 'active' && !target.password_hash ? 'invited' : (body.status ?? target.status);
  tx(() => {
    run('UPDATE users SET name = ?, role = ?, status = ? WHERE id = ?', body.name ?? target.name, body.role ?? target.role, status, target.id);
    if (status !== 'disabled') return;
    revokeSessions(target.id);
    run('DELETE FROM invites WHERE user_id = ?', target.id);
  });
  emit({ type: 'users' });
  return toUser(get<UserRow>('SELECT * FROM users WHERE id = ?', target.id)!);
});

export const DELETE = route<Params>({ admin: true }, ({ params, user }) => {
  const target = targetUser(params.id, user);
  if (target.email === ADMIN_EMAIL) throw new HttpError(403, `${ADMIN_EMAIL} ne peut pas être supprimé.`);
  if (target.status !== 'invited') throw new HttpError(409, 'Seule une invitation en attente peut être supprimée. Désactivez ce compte à la place.');
  run('DELETE FROM users WHERE id = ?', target.id);
  emit({ type: 'users' });
});
