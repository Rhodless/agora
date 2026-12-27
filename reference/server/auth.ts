import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import type { User } from '../types.ts';
import { get, run } from './db.ts';
import { hashToken, SESSION_COOKIE } from './password.ts';

export { hashPassword, hashToken, teamEmail, SESSION_COOKIE, verifyPassword } from './password.ts';

const SESSION_MS = 30 * 24 * 3600_000;
const INVITE_MS = 7 * 24 * 3600_000;

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: User['role'];
  status: User['status'];
  color: string;
  password_hash: string | null;
  created_at: number;
  last_seen_at: number | null;
}

export const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  name: r.name,
  role: r.role,
  status: r.status,
  color: r.color,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
});

export async function openSession(userId: string) {
  // Un autre compte était peut-être ouvert ici : son jeton ne doit pas rester valable une fois remplacé.
  await closeSession();
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  run('DELETE FROM sessions WHERE expires_at < ?', now);
  run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', hashToken(token), userId, now, now + SESSION_MS);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // L'app est servie en http sur le réseau local ; derrière un domaine en https, mettre AGORA_SECURE=1.
    secure: process.env.AGORA_SECURE === '1',
    path: '/',
    maxAge: SESSION_MS / 1000,
  });
}

export async function closeSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
  jar.delete(SESSION_COOKIE);
}

/** Déconnecte un compte partout (mot de passe changé, compte désactivé). `keep` : jeton de session à garder. */
export function revokeSessions(userId: string, keep?: string) {
  run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', userId, keep ? hashToken(keep) : '');
}

// Le serveur MCP appelle les routes de l'app au nom du porteur d'une clé. Sur globalThis : Next duplique les modules par route.
const g = globalThis as unknown as { __agoraActing?: AsyncLocalStorage<User> };
const acting = (g.__agoraActing ??= new AsyncLocalStorage<User>());
export const actAs = <T>(user: User, fn: () => T): T => acting.run(user, fn);

/** Porteur d'une clé MCP. Une clé n'ouvre que /api/mcp, jamais les autres routes. */
export function tokenUser(secret: string): User | null {
  const row = get<UserRow & { token_id: string }>(
    `SELECT u.*, t.id AS token_id FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = ? AND u.status != 'disabled'`,
    hashToken(secret),
  );
  if (!row) return null;
  run('UPDATE tokens SET last_used_at = ? WHERE id = ?', Date.now(), row.token_id);
  return toUser(row);
}

export async function currentUser(): Promise<User | null> {
  const actor = acting.getStore();
  if (actor) return actor;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const now = Date.now();
  const row = get<UserRow>(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`,
    hashToken(token),
    now,
  );
  if (!row) return null;
  if (now - (row.last_seen_at ?? 0) > 60_000) run('UPDATE users SET last_seen_at = ? WHERE id = ?', now, row.id);
  return toUser(row);
}

/** Lien à usage unique pour choisir son mot de passe. Un nouveau lien annule le précédent. */
export function createInvite(userId: string): string {
  const token = randomBytes(24).toString('base64url');
  run('DELETE FROM invites WHERE user_id = ?', userId);
  run('INSERT INTO invites (token_hash, user_id, expires_at) VALUES (?, ?, ?)', hashToken(token), userId, Date.now() + INVITE_MS);
  return `/invitation/${token}`;
}

export const inviteUser = (token: string) =>
  get<UserRow>(
    `SELECT u.* FROM invites i JOIN users u ON u.id = i.user_id
     WHERE i.token_hash = ? AND i.expires_at > ? AND u.status != 'disabled'`,
    hashToken(token),
    Date.now(),
  );
