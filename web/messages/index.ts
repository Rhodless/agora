import type { Locale } from '@/lib/types';
import enAnswer from './en/answer.json';
import enAsk from './en/ask.json';
import enCommon from './en/common.json';
import enErrors from './en/errors.json';
import enSettings from './en/settings.json';
import enStage from './en/stage.json';
import frAnswer from './fr/answer.json';
import frAsk from './fr/ask.json';
import frCommon from './fr/common.json';
import frErrors from './fr/errors.json';
import frSettings from './fr/settings.json';
import frStage from './fr/stage.json';

const en = {
  common: enCommon,
  ask: enAsk,
  stage: enStage,
  answer: enAnswer,
  settings: enSettings,
  errors: enErrors,
};
const fr = {
  common: frCommon,
  ask: frAsk,
  stage: frStage,
  answer: frAnswer,
  settings: frSettings,
  errors: frErrors,
};

/** English is the source: its files give the keys, the others are checked against them (`bun run i18n`). */
export type Messages = typeof en;
export const MESSAGES: Record<Locale, Messages> = { en, fr };
