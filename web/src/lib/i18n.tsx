'use client';

import { type ReactNode, useEffect, useMemo, useSyncExternalStore } from 'react';
import { createTranslator, IntlProvider, useLocale, useTranslations } from 'use-intl';
import { loadMessages, type Messages } from '../../messages';
import { local } from './storage';
import {
  LOCALES,
  type Locale,
  type Note,
  type Priority,
  type ProblemStatus,
  type SolutionStatus,
  type VoteValue,
} from './types';

declare module 'use-intl' {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}

/** `const t = useT('chat')`, then `t('send')`. Keys are checked by TypeScript, plurals follow ICU. */
export const useT = useTranslations;

interface Current {
  locale: Locale;
  messages: Messages;
}
let current: Current | null = null;
let wanted: Locale | null = null;
const subs = new Set<() => void>();

const isLocale = (x: string | null | undefined): x is Locale => !!x && x in LOCALES;

/** Language before anyone chose one: the last used here, else the browser's, else English. */
function guessLocale(): Locale {
  const stored = local.read('locale', '');
  return isLocale(stored) ? stored : (navigator.languages.map((l) => l.slice(0, 2)).find(isLocale) ?? 'en');
}

/** Switches the whole app, without a reload. */
export async function setLocale(locale: Locale) {
  if (wanted === locale) return;
  wanted = locale;
  const messages = await loadMessages(locale).catch(() => null);
  if (wanted !== locale) return; // A later choice won.
  if (!messages) {
    wanted = null;
    // Not a single file came. With no words at all the page is blank: ask again until the server is back.
    if (!current) setTimeout(() => void setLocale(locale), 2000);
    return;
  }
  local.write('locale', locale);
  document.documentElement.lang = locale;
  current = { locale, messages };
  subs.forEach((f) => f());
}

/** Renders nothing until the language is loaded: words never flash in another one. */
export function I18nProvider({ children }: { children: ReactNode }) {
  const c = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => current,
    () => null,
  );
  useEffect(() => {
    if (!wanted) void setLocale(guessLocale());
  }, []);
  if (!c) return null;
  return (
    <IntlProvider locale={c.locale} messages={c.messages} timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}>
      {children}
    </IntlProvider>
  );
}

/** Sentence for a code sent by the server, in the reader's language. Usable outside React, for toasts. */
export function noteText(note: Note): string {
  if (!current) return note.code;
  const known = current.messages.errors as Record<string, string>;
  const code = note.code in known ? note.code : 'internal';
  return createTranslator({ locale: current.locale, messages: current.messages, namespace: 'errors' })(
    code as keyof Messages['errors'],
    note.params as never,
  );
}

/** Same as `useT('common')`, outside React. */
export function common(
  key: Extract<
    { [K in keyof Messages['common']]: Messages['common'][K] extends string ? K : never }[keyof Messages['common']],
    string
  >,
): string {
  return current?.messages.common[key] ?? key;
}

/** Words for the values the server sends. */
export function useLabels() {
  const t = useT('common');
  return {
    status: (s: ProblemStatus) => t(`status.${s}`),
    priority: (p: Priority) => t(`priority.${p}`),
    solution: (s: SolutionStatus) => t(`solution.${s}`),
    vote: (v: VoteValue) => t(`vote.${v}`),
    /** Vendors invent levels: an unknown one is shown as is. */
    effort: (e: string) => (t.has(`effort.${e}` as never) ? t(`effort.${e}` as 'effort.low') : e),
  };
}

const DAY = 86_400_000;
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** Dates as people say them. */
export function useDates() {
  const locale = useLocale();
  const t = useT('common');
  return useMemo(() => {
    // "en-GB" writes dates its own way: the region set in the browser counts when it is one of this language.
    const region = navigator.languages.find((l) => l.split('-')[0] === locale) ?? locale;
    // French says "1er janvier", which Intl does not know.
    const first = (s: string) => (locale === 'fr' ? s.replace(/(^|\s)1(?=\s\p{L})/u, '$11er') : s);
    const f = (o: Intl.DateTimeFormatOptions) => {
      const format = new Intl.DateTimeFormat(region, o);
      return { format: (at: number) => first(format.format(at)) };
    };
    const time = f({ timeStyle: 'short' });
    const day = f({ day: 'numeric', month: 'short' });
    const dayYear = f({ day: 'numeric', month: 'short', year: 'numeric' });
    const long = f({ weekday: 'long', day: 'numeric', month: 'long' });
    const longYear = f({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const full = f({ dateStyle: 'long', timeStyle: 'short' });
    const relative = new Intl.RelativeTimeFormat(locale, { style: 'short' });
    const sameYear = (at: number, now: number) => new Date(at).getFullYear() === new Date(now).getFullYear();
    const days = (at: number, now: number) => Math.round((midnight(now) - midnight(at)) / DAY);
    return {
      time: (at: number) => time.format(at),
      /** "3 Dec". */
      date: (at: number) => day.format(at),
      full: (at: number) => full.format(at),
      /** "just now", "12 min ago", "14:32", "yesterday", "3 Dec". */
      ago(at: number, now = Date.now()) {
        const min = Math.floor((now - at) / 60_000);
        if (min < 1) return t('justNow');
        if (min < 60) return relative.format(-min, 'minute');
        const d = days(at, now);
        if (d === 0) return time.format(at);
        if (d === 1) return t('yesterday');
        return (sameYear(at, now) ? day : dayYear).format(at);
      },
      /** Day separator of a conversation. */
      day(at: number, now = Date.now()) {
        const d = days(at, now);
        if (d === 0) return t('dayToday');
        if (d === 1) return t('dayYesterday');
        const s = (sameYear(at, now) ? long : longYear).format(at);
        return s.charAt(0).toLocaleUpperCase(locale) + s.slice(1);
      },
    };
  }, [locale, t]);
}
