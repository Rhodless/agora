'use client';

import { useEffect } from 'react';
import { COLUMN, Page } from '@/components/page';
import { Failed } from '@/components/states';
import { Choice, HIT } from '@/components/ui/controls';
import { useAdmin, useAgents, useMe, usePatchSettings, usePeople, useProviders, useSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { Account } from './account';
import { Command } from './command';
import { ModelList, Models } from './models';
import { About, Language, Section } from './parts';
import { People } from './people';

type Part = 'models' | 'people' | 'account';

/**
 * `/settings`: who debates, then how long, in which language, what they know about you, and Claude Code. Where people
 * sign in, what belongs to each of them is apart, and so is the list of people.
 */
export function Settings({ part }: { part: Part }) {
  const t = useT('settings');
  const { accounts } = useMe().data!;
  const agents = useAgents();
  const providers = useProviders();
  const people = usePeople();
  const reads = part === 'models' ? [agents, providers] : part === 'people' ? [people] : [];
  const failure = reads.find((r) => !r.data && r.error)?.error;
  // Whoever comes to see the models wants to know how they are now: the server looks again at those it has not heard
  // of for five minutes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival.
  useEffect(() => void (part === 'models' && providers.refetch()), []);
  const shown = accounts ? part : 'models';

  return (
    <Page
      title={accounts ? t(`part.${shown}`) : t('title')}
      heading={accounts ? <Parts shown={shown} /> : <p className="font-[500]">{t('title')}</p>}
    >
      {failure ? (
        <Failed text={failure.message} retry={() => reads.forEach((r) => void r.refetch())} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className={cn(COLUMN, 'animate-fade pt-14 pb-20 max-md:pt-6')}>
            {shown === 'people' && <People />}
            {shown === 'account' && <Account />}
            {shown === 'models' && <Debates />}
            {!accounts && (
              <>
                <Language />
                <About />
                {/* Behind a public name, a proxy asks who comes in: a command alone would not get through. */}
                {/^(localhost|[\d.]+)$/.test(location.hostname) && (
                  <Section title={t('connect')} text={t('connectText')}>
                    <Command text={`claude mcp add --scope user --transport http agora ${location.origin}/api/mcp`} />
                  </Section>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}

function Parts({ shown }: { shown: Part }) {
  const t = useT('settings');
  return (
    <nav aria-label={t('title')} className="flex gap-0.5">
      {(['models', 'people', 'account'] as const).map((part) => (
        <Link
          key={part}
          href={part === 'models' ? '/settings' : `/settings/${part}`}
          aria-current={part === shown ? 'page' : undefined}
          className={cn(
            HIT,
            'flex h-7 items-center rounded-md px-2 font-[500] whitespace-nowrap text-soft transition-colors duration-100 hover:bg-hover hover:text-ink aria-[current=page]:bg-active aria-[current=page]:text-ink',
          )}
        >
          {t(`part.${part}`)}
        </Link>
      ))}
    </nav>
  );
}

/** Who debates, and how long. Only an admin changes it. */
function Debates() {
  const t = useT('settings');
  const admin = useAdmin();
  const patch = usePatchSettings();
  const rounds = useSettings().data!.rounds as 3;
  return (
    <>
      {admin ? <Models /> : <ModelList />}
      <Section title={t('rounds')}>
        {admin && (
          <Choice
            label={t('rounds')}
            options={[2, 3, 4, 5].map((n) => ({ value: n, label: n }))}
            value={rounds}
            onPick={(rounds) => patch.mutate({ rounds })}
          />
        )}
        <p role="status" className={admin ? 'mt-2 text-[13px] text-soft' : 'text-soft'}>
          {!admin && <strong className="font-semibold text-ink">{t('roundsCount', { count: rounds })}</strong>}{' '}
          {t(`roundsText.${rounds}`)}
        </p>
      </Section>
    </>
  );
}
