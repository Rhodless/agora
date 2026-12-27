import { EMAIL_DOMAIN } from '../../lib/types.ts';

export const PASSWORD_MIN = 10;

const SUFFIX = `@${EMAIL_DOMAIN}`;

/** « Hugo@example.com » donne « Hugo » : l'adresse entière, collée ou remplie par un gestionnaire, est acceptée. */
export const stripDomain = (raw: string) => {
  const v = raw.trim();
  return v.toLowerCase().endsWith(SUFFIX) ? v.slice(0, -SUFFIX.length) : v;
};

/** Adresse complète, ou la phrase à montrer sous le champ. */
export function readAddress(raw: string): { email: string } | { error: string } {
  const local = stripDomain(raw).toLowerCase();
  if (!local) return { error: 'Indiquez votre adresse.' };
  if (local.includes('@')) return { error: `Seules les adresses ${SUFFIX} ont accès à Agora.` };
  if (!/^[a-z0-9._%+-]+$/.test(local)) return { error: 'Cette adresse contient un caractère non autorisé.' };
  return { email: local + SUFFIX };
}

/**
 * Chemin interne ou « / ». Les caractères de contrôle sont refusés parce que le navigateur les retire :
 * « /⇥/site.com » deviendrait « //site.com ».
 */
export const safeReturn = (raw: unknown) =>
  // eslint-disable-next-line no-control-regex
  typeof raw === 'string' && /^\/(?!\/)[^\\\u0000-\u001f]*$/.test(raw) ? raw : '/';

/** 0 vide, 1 insuffisant, 2 correct, 3 solide. Le texte ne change qu'avec le niveau, pour ne pas être annoncé à chaque touche. */
export function passwordLevel(pw: string): { level: 0 | 1 | 2 | 3; text: string } {
  if (!pw) return { level: 0, text: `${PASSWORD_MIN} caractères minimum.` };
  if (pw.length < PASSWORD_MIN) return { level: 1, text: `Trop court : ${PASSWORD_MIN} caractères minimum.` };
  if (new Set(pw).size < 6) return { level: 1, text: 'Trop facile à deviner : variez les caractères.' };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(pw)).length;
  if (pw.length >= 16 || (pw.length >= 12 && kinds >= 3)) return { level: 3, text: 'Solide.' };
  return { level: 2, text: 'Correct. Plus long, il serait plus sûr.' };
}
