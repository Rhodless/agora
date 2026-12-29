import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { Choice, Textarea } from '@/components/ui/controls';
import { usePatchSettings, useSettings } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { useKept } from '@/lib/storage';
import { LOCALES, type Locale, MAX_TEXT } from '@/lib/types';

export const Section = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => (
  <section className="mt-9">
    <h2 className="heading">{title}</h2>
    {text && <p className="mt-0.5 text-pretty text-soft">{text}</p>}
    <div className="mt-2.5">{children}</div>
  </section>
);

/** Saved by itself, a moment after the last letter and when the person leaves the field. */
function AboutText({ saved }: { saved: string }) {
  const t = useT('settings');
  const patch = usePatchSettings();
  // A session can end before it is saved: it is then found again.
  const [draft, setDraft] = useKept<string | null>('about', null);
  const [text, setText] = useState(draft ?? saved);
  const [known, setKnown] = useState(saved);
  // Changed in another tab: shown here, unless something is being typed or could not be saved.
  if (saved !== known) {
    setKnown(saved);
    if (text === known && !patch.isError) setText(saved);
  }
  const typed = useRef(text);
  typed.current = text;
  const save = () => {
    if (text === saved) return;
    const done = () => typed.current === text && setDraft(null);
    patch.mutateAsync({ about: text }).then(done, () => {}); // Refused: a toast says why.
  };
  const last = useRef(save);
  last.current = save;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the typing starts the wait again.
  useEffect(() => {
    const timer = setTimeout(save, 800);
    return () => clearTimeout(timer);
  }, [text]);
  // The person may leave before the wait is over.
  useEffect(() => () => void last.current(), []);
  return (
    <>
      <Textarea
        aria-label={t('about')}
        rows={3}
        value={text}
        maxLength={MAX_TEXT}
        placeholder={t('aboutExample')}
        onChange={(e) => (setText(e.target.value), setDraft(e.target.value === saved ? null : e.target.value))}
        onBlur={save}
      />
      <p role="status" className="h-0 pt-1 text-[13px] text-soft">
        {patch.isSuccess && text === saved && t('saved')}
      </p>
    </>
  );
}

export function Language() {
  const t = useT('settings');
  const patch = usePatchSettings();
  return (
    <Section title={t('language')}>
      <Choice
        label={t('language')}
        options={Object.entries(LOCALES).map(([value, label]) => ({ value: value as Locale, label }))}
        value={useLocale()}
        onPick={(locale) => patch.mutate({ locale })}
      />
    </Section>
  );
}

export function About() {
  const t = useT('settings');
  const { data: settings } = useSettings();
  return (
    <Section title={t('about')} text={t('aboutHint')}>
      <AboutText saved={settings!.about} />
    </Section>
  );
}
