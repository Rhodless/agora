import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { hashToken } from '@/lib/server/auth';
import { all, get, newId, run } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';
import type { ApiToken } from '@/lib/types';

const SELECT = 'SELECT id, name, created_at AS createdAt, last_used_at AS lastUsedAt FROM tokens';

export const GET = route({}, ({ user }) => all<ApiToken>(`${SELECT} WHERE user_id = ? ORDER BY created_at DESC`, user.id).map((t) => ({ ...t })));

const input = z.object({ name: z.string('Donnez un nom à la connexion.').trim().min(1, 'Donnez un nom à la connexion.').max(60, 'Un nom fait 60 caractères au maximum.') });

export const POST = route({ body: input }, ({ user, body }) => {
  if (get<{ n: number }>('SELECT count(*) AS n FROM tokens WHERE user_id = ?', user.id)!.n >= 20) throw new HttpError(409, 'Vous avez déjà 20 connexions. Supprimez celles qui ne servent plus.');
  const id = newId();
  const secret = `agora_${randomBytes(32).toString('base64url')}`;
  run('INSERT INTO tokens (id, token_hash, user_id, name, created_at) VALUES (?, ?, ?, ?, ?)', id, hashToken(secret), user.id, body.name, Date.now());
  return { token: { ...get<ApiToken>(`${SELECT} WHERE id = ?`, id)! }, secret };
});
