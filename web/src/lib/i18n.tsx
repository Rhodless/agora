'use client';

import { type ReactNode, useEffect, useMemo } from 'react';
import { createTranslator, IntlProvider, useLocale, useTranslations } from 'use-intl';
import { MESSAGES, type Messages } from '../../messages';
import type { Locale, Note } from './types';

declare module 'use-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}

/** `const t = useT('ask')`, then `t('start')`. Keys are checked by TypeScript, plurals follow ICU. */
export const useT = useTranslations;

/** The language on screen, for what is written outside of React: toasts and errors. */
let shown: Locale = 'en';

export function Words({ locale, children }: { locale: Locale; children: ReactNode }) {
  shown = locale; // Not in an effect: what is inside may need it to draw itself.
  useEffect(() => void (document.documentElement.lang = locale), [locale]);
  return (
    <IntlProvider
      locale={locale}
      messages={MESSAGES[locale]}
      timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
    >
      {children}
    </IntlProvider>
  );
}

/** The sentence of a code sent by the server. */
export function noteText(note: Note): string {
  const known = note.code in MESSAGES[shown].errors ? (note.code as keyof Messages['errors']) : 'internal';
  return createTranslator({ locale: shown, messages: MESSAGES[shown], namespace: 'errors' })(
    known,
    note.params as never,
  );
}

type Plain<T> = { [K in keyof T]: T[K] extends string ? K : never }[keyof T];
/** Same as `useT('common')`, outside of React. */
export const common = (key: Plain<Messages['common']>): string => MESSAGES[shown].common[key];

const DAY = 86_400_000;
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** Dates as people say them. */
export function useDates() {
  const locale = useLocale();
  const t = useT('common');
  return useMemo(() => {
    // The browser knows the region: 24 hours or 12, the day before the month or after.
    const region = navigator.languages.find((l) => l.split('-')[0] === locale) ?? locale;
    const write = (at: number, format: Intl.DateTimeFormatOptions) => {
      const text = new Intl.DateTimeFormat(region, format).format(at);
      // French says "1er janvier", which Intl does not know.
      return locale === 'fr' ? text.replace(/(^|\s)1(?=\s\p{L})/u, '$11er') : text;
    };
    /** "14:32". */
    const time = (at: number) => write(at, { timeStyle: 'short' });
    /** "27 December", with the year when it is another one. */
    const date = (at: number, now = Date.now()) => {
      const year = new Date(at).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric';
      return write(at, { day: 'numeric', month: 'long', year });
    };
    /** "just now", "12 min ago", "14:32", "yesterday", "3 December". */
    const ago = (at: number, now = Date.now()) => {
      const minutes = Math.floor((now - at) / 60_000);
      if (minutes < 1) return t('justNow');
      if (minutes < 60) return new Intl.RelativeTimeFormat(locale, { style: 'short' }).format(-minutes, 'minute');
      const days = Math.round((midnight(now) - midnight(at)) / DAY);
      return days === 0 ? time(at) : days === 1 ? t('yesterday') : date(at, now);
    };
    return { time, date, ago };
  }, [locale, t]);
}
