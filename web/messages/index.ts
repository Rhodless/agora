import type { Locale } from '@/lib/types';
import enAsk from './en/ask.json';
import enAuth from './en/auth.json';
import enChat from './en/chat.json';
import enCommon from './en/common.json';
import enErrors from './en/errors.json';
import enSettings from './en/settings.json';
import frAsk from './fr/ask.json';
import frAuth from './fr/auth.json';
import frChat from './fr/chat.json';
import frCommon from './fr/common.json';
import frErrors from './fr/errors.json';
import frSettings from './fr/settings.json';

const en = {
  common: enCommon,
  auth: enAuth,
  ask: enAsk,
  chat: enChat,
  settings: enSettings,
  errors: enErrors,
};
const fr = {
  common: frCommon,
  auth: frAuth,
  ask: frAsk,
  chat: frChat,
  settings: frSettings,
  errors: frErrors,
};

/** English is the source: its files give the keys, the others are checked against them (`bun run i18n`). */
export type Messages = typeof en;
export const MESSAGES: Record<Locale, Messages> = { en, fr };
