import { z } from 'zod';
import { openSession, teamEmail, toUser, type UserRow, verifyPassword } from '@/lib/server/auth';
import { get } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';
import { countAttempt, waitMinutes } from '../throttle';

const body = z.object({
  email: z.string('Indiquez votre adresse.').max(200, 'Cette adresse est trop longue.'),
  password: z.string('Indiquez votre mot de passe.').max(200, 'Ce mot de passe est trop long.'),
});

export const POST = route({ public: true, body }, async ({ req, body }) => {
  const email = teamEmail(body.email);
  if (!email) throw new HttpError(400, 'Connectez-vous avec une adresse @example.com.');

  // Next ne remplit cet en-tête que s'il est absent : un client peut le falsifier, d'où la limite par adresse en plus.
  const ip = req.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'inconnue';
  const keys = [`mail:${email}`, `ip:${ip}`];
  const wait = waitMinutes(keys);
  if (wait) throw new HttpError(429, `Trop d’essais. Réessayez dans ${wait} min.`);

  const forget = countAttempt(keys);
  const row = get<UserRow>('SELECT * FROM users WHERE email = ?', email);
  if (!(await verifyPassword(body.password, row?.password_hash)) || !row) throw new HttpError(401, 'Adresse ou mot de passe incorrect.');
  forget();
  // Relu après l'attente : le compte a pu être désactivé entre-temps. Le mot de passe est bon, on peut dire pourquoi.
  const user = get<UserRow>('SELECT * FROM users WHERE id = ?', row.id);
  if (user?.status !== 'active') throw new HttpError(403, 'Votre compte est désactivé. Demandez à un administrateur de le réactiver.');

  await openSession(user.id);
  return toUser(user);
});
