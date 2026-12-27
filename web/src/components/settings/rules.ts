import type { SignIn } from '../../lib/types.ts';

// Same lists as the server (crates/agora-store/src/settings.rs), which has the last word: here they only answer sooner.
const PUBLIC_BRANDS = [
  'aol',
  'gmail',
  'gmx',
  'googlemail',
  'hotmail',
  'live',
  'msn',
  'outlook',
  'rocketmail',
  'yahoo',
  'yandex',
  'ymail',
];
const PUBLIC_DOMAINS = [
  '126.com',
  '163.com',
  'bluewin.ch',
  'comcast.net',
  'docomo.ne.jp',
  'duck.com',
  'fastmail.com',
  'free.fr',
  'hey.com',
  'icloud.com',
  'laposte.net',
  'libero.it',
  'mac.com',
  'mail.com',
  'mail.ru',
  'me.com',
  'naver.com',
  'orange.fr',
  'pm.me',
  'proton.me',
  'protonmail.com',
  'qq.com',
  'sapo.pt',
  'sfr.fr',
  't-online.de',
  'tuta.com',
  'tutanota.com',
  'uol.com.br',
  'virgilio.it',
  'wanadoo.fr',
  'web.de',
  'zoho.com',
];
/** Mail providers where anyone can get an address: never a company's domain. */
export function isPublicDomain(domain: string) {
  const [name = '', ...ending] = domain.split('.');
  return PUBLIC_DOMAINS.includes(domain) || (PUBLIC_BRANDS.includes(name) && ending.every((l) => l.length <= 3));
}

/**
 * `@Acme.com`, `jane@acme.com` and `https://www.acme.com/about` all give `acme.com`; `bücher.de` its written form in
 * addresses. `null` when it is not a domain.
 */
export function readDomain(raw: string): string | null {
  let v = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, '')
    .replace(/[/?#].*$/, '')
    .replace(/^.*@/, '')
    .replace(/\.$/, '');
  if (/[^\0-\x7f]/.test(v)) v = URL.canParse(`http://${v}`) ? new URL(`http://${v}`).hostname : '';
  return v.length <= 253 && /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+(?!\d+$)[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/.test(v)
    ? v
    : null;
}

/** Splits what was typed or pasted: spaces, commas, semicolons and new lines separate domains. */
export function readDomains(raw: string): { domains: string[]; wrong: string[] } {
  const domains: string[] = [];
  const wrong: string[] = [];
  for (const part of raw.split(/[\s,;、，]+/).filter(Boolean)) {
    const d = readDomain(part);
    if (!d) wrong.push(part);
    else if (!domains.includes(d)) domains.push(d);
  }
  return { domains, wrong };
}

export const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1).toLowerCase();

/** Before the `@`, the characters `clean_email` accepts on the server. */
const LOCAL = /^(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[^@]+$/i;
export const isEmail = (v: string) => LOCAL.test(v) && readDomain(domainOf(v)) === domainOf(v);

export type AddressError = 'empty' | 'wrong' | 'outside';

/**
 * Full address in one of the domains, when there are any, or what is wrong with it. With a single domain, what comes
 * before the `@` is enough.
 */
export function readAddress(raw: string, domains: string[]): { email: string } | { error: AddressError } {
  const v = raw.trim().toLowerCase();
  if (!v) return { error: 'empty' };
  const email = v.includes('@') || domains.length !== 1 ? v : `${v}@${domains[0]}`;
  if (!isEmail(email)) return { error: 'wrong' };
  return !domains.length || domains.includes(domainOf(email)) ? { email } : { error: 'outside' };
}

/** `jane@acme.com` or `Agora <jane@acme.com>`. */
export const isSender = (v: string) => isEmail(v.match(/^[^<>]*<([^<>]+)>$/)?.[1] ?? v);

/** `marie.dupont-blanc` gives `Marie Dupont Blanc`. */
export const nameFrom = (local: string) =>
  local
    .split(/[._+-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

/** Anyone in the domains can come in by themselves: an address is proved by a code, so not without a mail server. */
export const joinsByDomain = (s: SignIn) => s.join === 'domain' && s.emailCodes;

type SignInChange = 'on' | 'off' | 'edit' | null;

/** What saving would do. */
export function signInChange(saved: SignIn, next: Pick<SignIn, 'mode' | 'domains' | 'join'>): SignInChange {
  if (saved.mode !== next.mode) return next.mode === 'email' ? 'on' : 'off';
  if (next.mode === 'none') return null;
  const same =
    saved.join === next.join &&
    saved.domains.length === next.domains.length &&
    saved.domains.every((d) => next.domains.includes(d));
  return same ? null : 'edit';
}

/**
 * Outgoing servers of common mail services. `username`: the one they give to everyone; otherwise it is the full
 * address.
 */
export const MAIL_SERVICES = [
  {
    id: 'google',
    name: 'Google Workspace',
    host: 'smtp.gmail.com',
    port: 587,
    note: 'appPassword',
    domains: ['gmail.com', 'googlemail.com'],
  },
  { id: 'microsoft', name: 'Microsoft 365', host: 'smtp.office365.com', port: 587, note: 'microsoft' },
  {
    id: 'fastmail',
    name: 'Fastmail',
    host: 'smtp.fastmail.com',
    port: 465,
    note: 'appPassword',
    domains: ['fastmail.com', 'fastmail.fm'],
  },
  { id: 'infomaniak', name: 'Infomaniak', host: 'mail.infomaniak.com', port: 465, note: 'mailbox' },
  { id: 'ovh', name: 'OVHcloud', host: 'ssl0.ovh.net', port: 465, note: 'mailbox' },
  { id: 'proton', name: 'Proton', host: 'smtp.protonmail.ch', port: 587, note: 'token' },
  { id: 'brevo', name: 'Brevo', host: 'smtp-relay.brevo.com', port: 587, note: 'key' },
  { id: 'resend', name: 'Resend', host: 'smtp.resend.com', port: 465, note: 'key', username: 'resend' },
  { id: 'sendgrid', name: 'SendGrid', host: 'smtp.sendgrid.net', port: 587, note: 'key', username: 'apikey' },
] as const satisfies {
  id: string;
  name: string;
  host: string;
  port: number;
  note: 'appPassword' | 'microsoft' | 'mailbox' | 'token' | 'key';
  username?: string;
  domains?: readonly string[];
}[];
export type MailService = (typeof MAIL_SERVICES)[number];

export const serviceByHost = (host: string): MailService | undefined =>
  MAIL_SERVICES.find((s) => s.host === host.trim().toLowerCase());
/** Only when the domain says it: a company domain does not tell who hosts its mail. */
export const serviceByDomain = (domain: string): MailService | undefined =>
  MAIL_SERVICES.find((s) => 'domains' in s && (s.domains as readonly string[]).includes(domain));
