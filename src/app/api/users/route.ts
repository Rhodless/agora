import { z } from 'zod';
import { tagColor } from '@/lib/labels';
import { createInvite, teamEmail, toUser, type UserRow } from '@/lib/server/auth';
import { emit } from '@/lib/server/bus';
import { get, newId, run, tx } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';
import { listUsers } from '@/lib/server/store';

const body = z.object({
  email: z.string('Indiquez une adresse.').max(200, 'Cette adresse est trop longue.'),
  name: z.string('Indiquez un nom.').trim().min(1, 'Indiquez un nom.').max(80, 'Ce nom est trop long.'),
  role: z.enum(['admin', 'member'], 'Ce rôle n’existe pas.'),
});

export const GET = route({}, () => listUsers());

export const POST = route({ admin: true, body }, ({ body }) => {
  const email = teamEmail(body.email);
  if (!email) throw new HttpError(400, 'Seules les adresses @example.com peuvent être invitées.');
  if (get('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, `${email} a déjà un compte.`);
  const id = newId();
  const link = tx(() => {
    run('INSERT INTO users (id, email, name, role, color, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, email, body.name, body.role, tagColor(email), Date.now());
    return createInvite(id);
  });
  emit({ type: 'users' });
  return { user: toUser(get<UserRow>('SELECT * FROM users WHERE id = ?', id)!), link };
});
