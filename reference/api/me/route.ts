import { cookies } from 'next/headers';
import { z } from 'zod';
import { TAG_COLORS } from '@/lib/labels';
import { hashPassword, revokeSessions, SESSION_COOKIE, toUser, type UserRow, verifyPassword } from '@/lib/server/auth';
import { emit } from '@/lib/server/bus';
import { get, run, tx } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';
import { PASSWORD_MIN } from '@/lib/types';
import { countAttempt, waitMinutes } from '../auth/throttle';

const body = z.object({
  name: z.string('Indiquez votre nom.').trim().min(1, 'Indiquez votre nom.').max(80, 'Ce nom est trop long.').optional(),
  color: z.enum(TAG_COLORS, 'Cette couleur n’existe pas.').optional(),
  password: z
    .object(
      {
        current: z.string('Indiquez votre mot de passe actuel.').max(200, 'Ce mot de passe est trop long.'),
        next: z
          .string('Choisissez un mot de passe.')
          .min(PASSWORD_MIN, `Choisissez un mot de passe d’au moins ${PASSWORD_MIN} caractères.`)
          .max(200, 'Ce mot de passe est trop long.'),
      },
      'Indiquez votre mot de passe actuel et le nouveau.',
    )
    .optional(),
});

export const GET = route({}, ({ user }) => user);

export const PATCH = route({ body }, async ({ user, body }) => {
  let hash: string | null = null;
  if (body.password) {
    const keys = [`me:${user.id}`];
    const wait = waitMinutes(keys);
    if (wait) throw new HttpError(429, `Trop d’essais. Réessayez dans ${wait} min.`);
    const forget = countAttempt(keys);
    const stored = get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)?.password_hash;
    if (!(await verifyPassword(body.password.current, stored))) throw new HttpError(400, 'Le mot de passe actuel est incorrect.');
    forget();
    hash = await hashPassword(body.password.next);
  }
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  tx(() => {
    run('UPDATE users SET name = coalesce(?, name), color = coalesce(?, color) WHERE id = ?', body.name ?? null, body.color ?? null, user.id);
    if (!hash) return;
    run('UPDATE users SET password_hash = ? WHERE id = ?', hash, user.id);
    run('DELETE FROM invites WHERE user_id = ?', user.id);
    revokeSessions(user.id, token);
  });
  emit({ type: 'users' });
  return toUser(get<UserRow>('SELECT * FROM users WHERE id = ?', user.id)!);
});
