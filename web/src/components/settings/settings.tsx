'use client';

import { type ReactNode, useEffect, useId, useState } from 'react';
import { Page } from '@/components/page';
import { Failed } from '@/components/states';
import { Textarea } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { useAgents, usePatchSettings, useProviders, useSettings } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { LOCALES, type Locale, MAX } from '@/lib/types';
import { Command } from './command';
import { Models } from './models';

/** `/settings`: who debates, then how long, in which language, what they know about you, and Claude Code. */
export function Settings() {
  const t = useT('settings');
  const agents = useAgents();
  const providers = useProviders();
  const settings = useSettings();
  const patch = usePatchSettings();
  const reads = [agents, providers, settings];
  const failure = reads.find((r) => !r.data && r.error)?.error;
  // Whoever comes to see the models wants to know how they are now: the server looks again at those it has not heard
  // of for five minutes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival.
  useEffect(() => void providers.refetch(), []);

  return (
    <Page title={t('title')} heading={t('title')}>
      {failure ? (
        <Failed text={failure.message} retry={() => reads.forEach((r) => void r.refetch())} />
      ) : (
        <div className="mx-auto w-full max-w-[812px] animate-fade px-6 pt-[clamp(8px,6vh,64px)] pb-24 max-md:px-4">
          <Models />
          <Section title={t('rounds')}>
            {settings.data ? (
              <Choice
                label={t('rounds')}
                options={[2, 3, 4, 5].map((n) => ({ value: n, label: t('roundsOf', { count: n }) }))}
                value={settings.data.rounds}
                onPick={(rounds) => patch.mutate({ rounds })}
              />
            ) : (
              <Skeleton className="h-11 w-90 max-w-full animate-late" />
            )}
            <p role="status" className="mt-2.5 min-h-6 text-[15px] text-soft">
              {settings.data && t(`roundsText.${settings.data.rounds as 3}`)}
            </p>
          </Section>
          <Section title={t('language')}>
            {settings.data ? (
              <Choice
                label={t('language')}
                options={Object.entries(LOCALES).map(([value, label]) => ({ value: value as Locale, label }))}
                value={settings.data.locale}
                onPick={(locale) => patch.mutate({ locale })}
              />
            ) : (
              <Skeleton className="h-11 w-48 animate-late" />
            )}
          </Section>
          <Section title={t('about')} text={t('aboutHint')}>
            {settings.data ? <About saved={settings.data.about} /> : <Skeleton className="h-23 animate-late" />}
          </Section>
          <Section title={t('connect')} text={t('connectText')}>
            <Command text={`claude mcp add --scope user --transport http agora ${location.origin}/api/mcp`} />
          </Section>
        </div>
      )}
    </Page>
  );
}

const Section = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => (
  <section className="mt-12">
    <h2 className="text-[18px] font-semibold">{title}</h2>
    {text && <p className="mt-0.5 text-[15px] text-pretty text-soft">{text}</p>}
    <div className="mt-3">{children}</div>
  </section>
);

/** A few choices side by side, one of them taken. */
function Choice<T extends string | number>({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onPick: (value: T) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="flex w-fit rounded-[9px] border border-line-strong p-[3px]">
      {options.map((o) => (
        <label
          key={o.value}
          className="relative flex min-h-9 items-center rounded-[6px] px-4 text-[16px] font-[500] text-soft transition-colors duration-140 select-none hover:text-ink has-checked:bg-ink has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue whitespace-nowrap max-md:px-2.5"
        >
          <input
            type="radio"
            name={name}
            className="absolute inset-0 cursor-pointer appearance-none outline-none"
            checked={o.value === value}
            onChange={() => onPick(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/** Saved by itself, a moment after the last letter and when the person leaves the field. */
function About({ saved }: { saved: string }) {
  const t = useT('settings');
  const patch = usePatchSettings();
  const [text, setText] = useState(saved);
  const [known, setKnown] = useState(saved);
  // Changed in another tab: shown here, unless something is being typed.
  if (saved !== known) {
    setKnown(saved);
    if (text === known) setText(saved);
  }
  const save = () => text !== saved && patch.mutate({ about: text });
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the typing starts the wait again.
  useEffect(() => {
    const timer = setTimeout(save, 800);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <>
      <Textarea
        aria-label={t('about')}
        rows={3}
        value={text}
        maxLength={MAX.about}
        placeholder={t('aboutExample')}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
      />
      <p role="status" className="h-0 pt-1 text-[15px] text-soft">
        {patch.isSuccess && text === saved && t('saved')}
      </p>
    </>
  );
}
