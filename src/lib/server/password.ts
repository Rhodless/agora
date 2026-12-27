import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { EMAIL_DOMAIN } from '../types.ts';

// Fonctions pures de l'authentification : sans base ni next/headers, donc utilisables par proxy.ts et par `node --test`.

export const SESSION_COOKIE = 'agora_session';

const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(password, salt, 64)).toString('hex')}`;
}

// Même coût de calcul quand le compte n'existe pas : le temps de réponse ne révèle pas les adresses inscrites.
const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(64)}`;
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const [salt, hash] = (stored ?? DUMMY).split(':');
  const ok = timingSafeEqual(await derive(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
  return ok && !!stored;
}

/** Adresse normalisée, ou null si elle n'est pas en @example.com. */
export function teamEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  return /^[a-z0-9._%+-]+$/.test(email.slice(0, email.lastIndexOf('@'))) && email.endsWith(`@${EMAIL_DOMAIN}`) ? email : null;
}
