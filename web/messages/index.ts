import type { Locale } from '@/lib/types';
import type auth from './en/auth.json';
import type chat from './en/chat.json';
import type common from './en/common.json';
import type composer from './en/composer.json';
import type emojis from './en/emojis.json';
import type errors from './en/errors.json';
import type models from './en/models.json';
import type problem from './en/problem.json';
import type problems from './en/problems.json';
import type settings from './en/settings.json';
import type setup from './en/setup.json';
import type shell from './en/shell.json';

/** English is the source: its files give the keys, the others are checked against them (`bun run i18n`). */
export interface Messages {
  common: typeof common;
  shell: typeof shell;
  problems: typeof problems;
  problem: typeof problem;
  chat: typeof chat;
  composer: typeof composer;
  emojis: typeof emojis;
  settings: typeof settings;
  models: typeof models;
  auth: typeof auth;
  setup: typeof setup;
  errors: typeof errors;
}

const NAMESPACES = [
  'common',
  'shell',
  'problems',
  'problem',
  'chat',
  'composer',
  'emojis',
  'settings',
  'models',
  'auth',
  'setup',
  'errors',
] as const;

type Tree = { [key: string]: string | Tree };
/** A key missing from a translation falls back to English. */
const over = (base: Tree, top: Tree): Tree =>
  Object.fromEntries(
    Object.entries(base).map(([k, v]) => {
      const t = top[k];
      return [k, typeof v === 'object' ? over(v, typeof t === 'object' ? t : {}) : typeof t === 'string' ? t : v];
    }),
  );

/** A file missing from a translation counts as empty; when none comes, the server is not answering. */
const read = async (locale: Locale): Promise<Tree> => {
  const files = await Promise.allSettled(
    NAMESPACES.map(async (n) => [n, (await import(`./${locale}/${n}.json`)).default as Tree] as const),
  );
  const found = files.flatMap((f) => (f.status === 'fulfilled' ? [f.value] : []));
  if (!found.length) throw new Error(`No messages for ${locale}`);
  return Object.fromEntries(found);
};

export async function loadMessages(locale: Locale): Promise<Messages> {
  const [en, own] = await Promise.all([read('en'), locale === 'en' ? {} : read(locale).catch(() => ({}))]);
  return over(en, own) as unknown as Messages;
}
