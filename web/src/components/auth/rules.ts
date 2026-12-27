/**
 * "ana@acme.com" becomes "ana" when the field already shows "@acme.com": a full address, pasted or filled by a password
 * manager, is accepted.
 */
export function stripDomain(raw: string, domains: string[]): string {
  const value = raw.trim();
  const suffix = `@${domains[0]}`;
  return domains.length === 1 && value.toLowerCase().endsWith(suffix.toLowerCase())
    ? value.slice(0, -suffix.length)
    : value;
}

/**
 * Full address, or what is wrong with it: a key of `auth.address`. `outside`: not in the listed domains. That is worth
 * a word, not a refusal: the owner, or people who joined under earlier rules, may have such an address.
 */
export function readAddress(
  raw: string,
  domains: string[],
): { email: string; outside: boolean } | { error: 'missing' | 'format' } {
  const allowed = domains.map((d) => d.toLowerCase());
  let value = raw.trim().toLowerCase();
  if (!value) return { error: 'missing' };
  if (allowed.length === 1 && !value.includes('@')) value += `@${allowed[0]}`;
  if (!/^[^\s@,;:<>()[\]\\"]+@[^\s@,;:<>()[\]\\"]+\.[^\s@.,;:<>()[\]\\"]+$/.test(value)) return { error: 'format' };
  return { email: value, outside: allowed.length > 0 && !allowed.includes(value.slice(value.indexOf('@') + 1)) };
}

/** A full address that none of the listed domains covers. */
export function isOutside(email: string, domains: string[]): boolean {
  const read = readAddress(email, domains);
  return !('error' in read) && read.outside;
}

export const CODE_LENGTH = 6;
/** Digits of a pasted code: "123 456", "Code: 123-456", or the full-width digits of a Japanese keyboard. */
export const readCode = (raw: string) => raw.normalize('NFKC').replace(/\D/g, '').slice(0, CODE_LENGTH);

/**
 * A path of this app, or "/". Control characters are refused because browsers drop them: "/<tab>/evil.com" would become
 * "//evil.com".
 */
export const safeReturn = (raw: unknown): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: they are what it refuses.
  typeof raw === 'string' && /^\/(?!\/)[^\\\u0000-\u001f]*$/.test(raw) ? raw : '/';

/**
 * 0 empty, 1 not enough, 2 fair, 3 strong. `text` is a key of `auth.level`: it only changes with the level, so it is
 * not announced at every keystroke.
 */
export function passwordLevel(
  password: string,
  min: number,
): { level: 0 | 1 | 2 | 3; text: 'empty' | 'short' | 'guessable' | 'fair' | 'strong' } {
  if (!password) return { level: 0, text: 'empty' };
  if (password.length < min) return { level: 1, text: 'short' };
  if (new Set(password).size < 6) return { level: 1, text: 'guessable' };
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z\d]/].filter((r) => r.test(password)).length;
  if (password.length >= 16 || (password.length >= 12 && kinds >= 3)) return { level: 3, text: 'strong' };
  return { level: 2, text: 'fair' };
}
