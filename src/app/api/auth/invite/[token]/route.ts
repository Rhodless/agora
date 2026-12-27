import { z } from 'zod';
import { hashPassword, hashToken, inviteUser, openSession, revokeSessions, toUser, type UserRow } from '@/lib/server/auth';
import { emit } from '@/lib/server/bus';
import { get, run, tx } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';

type Params = { token: string };

const body = z.object({
  name: z.string('Indiquez votre nom.').trim().min(1, 'Indiquez votre nom.').max(80, 'Ce nom est trop long.'),
  password: z
    .string('Choisissez un mot de passe.')
    .min(10, 'Choisissez un mot de passe d’au moins 10 caractères.')
    .max(200, 'Ce mot de passe est trop long.'),
});

function invited(token: string): UserRow {
  const user = inviteUser(token);
  if (!user) throw new HttpError(404, 'Ce lien a expiré ou a déjà servi. Demandez-en un nouveau à un administrateur.');
  return user;
}

export const GET = route<Params>({ public: true }, ({ params }) => {
  const { email, name } = invited(params.token);
  return { email, name };
});

export const POST = route<Params, z.infer<typeof body>>({ public: true, body }, async ({ params, body }) => {
  invited(params.token);
  const hash = await hashPassword(body.password);
  // Le lien est relu puis supprimé dans la même transaction : la seconde de deux requêtes simultanées ne le trouve plus.
  const id = tx(() => {
    const user = invited(params.token);
    run('DELETE FROM invites WHERE token_hash = ?', hashToken(params.token));
    run(`UPDATE users SET name = ?, password_hash = ?, status = 'active' WHERE id = ?`, body.name, hash, user.id);
    revokeSessions(user.id);
    return user.id;
  });
  await openSession(id);
  emit({ type: 'users' });
  return toUser(get<UserRow>('SELECT * FROM users WHERE id = ?', id)!);
});
