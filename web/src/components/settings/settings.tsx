'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { COLUMN, Page } from '@/components/page';
import { Failed } from '@/components/states';
import { Choice, Textarea } from '@/components/ui/controls';
import { useAgents, usePatchSettings, useProviders, useSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { LOCALES, type Locale, MAX_TEXT } from '@/lib/types';
import { Command } from './command';
import { Models } from './models';

/** `/settings`: who debates, then how long, in which language, what they know about you, and Claude Code. */
export function Settings() {
  const t = useT('settings');
  const locale = useLocale();
  const agents = useAgents();
  const providers = useProviders();
  const { data: settings } = useSettings();
  const patch = usePatchSettings();
  const reads = [agents, providers];
  const failure = reads.find((r) => !r.data && r.error)?.error;
  // Whoever comes to see the models wants to know how they are now: the server looks again at those it has not heard
  // of for five minutes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival.
  useEffect(() => void providers.refetch(), []);

  if (!settings) return null; // The app is only drawn once they are read.
  return (
    <Page title={t('title')} heading={<p className="font-[500]">{t('title')}</p>}>
      {failure ? (
        <Failed text={failure.message} retry={() => reads.forEach((r) => void r.refetch())} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className={cn(COLUMN, 'animate-fade pt-14 pb-20 max-md:pt-6')}>
            <Models />
            <Section title={t('rounds')}>
              <Choice
                label={t('rounds')}
                options={[2, 3, 4, 5].map((n) => ({ value: n, label: n }))}
                value={settings.rounds}
                onPick={(rounds) => patch.mutate({ rounds })}
              />
              <p role="status" className="mt-2 text-[13px] text-soft">
                {t(`roundsText.${settings.rounds as 3}`)}
              </p>
            </Section>
            <Section title={t('language')}>
              <Choice
                label={t('language')}
                options={Object.entries(LOCALES).map(([value, label]) => ({ value: value as Locale, label }))}
                value={locale}
                onPick={(locale) => patch.mutate({ locale })}
              />
            </Section>
            <Section title={t('about')} text={t('aboutHint')}>
              <About saved={settings.about} />
            </Section>
            {/* Behind a public name, a proxy asks who comes in: a command alone would not get through. */}
            {/^(localhost|[\d.]+)$/.test(location.hostname) && (
              <Section title={t('connect')} text={t('connectText')}>
                <Command text={`claude mcp add --scope user --transport http agora ${location.origin}/api/mcp`} />
              </Section>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}

const Section = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => (
  <section className="mt-9">
    <h2 className="heading">{title}</h2>
    {text && <p className="mt-0.5 text-pretty text-soft">{text}</p>}
    <div className="mt-2.5">{children}</div>
  </section>
);

/** Saved by itself, a moment after the last letter and when the person leaves the field. */
function About({ saved }: { saved: string }) {
  const t = useT('settings');
  const patch = usePatchSettings();
  const [text, setText] = useState(saved);
  const [known, setKnown] = useState(saved);
  // Changed in another tab: shown here, unless something is being typed or could not be saved.
  if (saved !== known) {
    setKnown(saved);
    if (text === known && !patch.isError) setText(saved);
  }
  const save = () => text !== saved && patch.mutate({ about: text });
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
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
      />
      <p role="status" className="h-0 pt-1 text-[13px] text-soft">
        {patch.isSuccess && text === saved && t('saved')}
      </p>
    </>
  );
}
