'use client';

import { AnimatePresence, motion } from 'motion/react';
import { useId } from 'react';
import { LoadError, PageHead, ReadOnlyNote, SaveMark, SettingRow, useSettingField } from '@/components/settings/parts';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem } from '@/components/ui/overlay';
import { useAgents, useMe, useSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import { Link } from '@/lib/router';
import { type Agent, MAX_ROUNDS, type Settings } from '@/lib/types';
import { LINK, Select } from './select';
import { alive, callsOf, stepsOf } from './util';

export function DebatesPanel() {
  const t = useT('models.debates');
  const me = useMe();
  const settings = useSettings();
  const agents = useAgents();
  const all = [me, settings, agents];
  const error = all.find((q) => q.error && !q.data)?.error;
  const admin = me.data?.role === 'admin';
  return (
    <>
      <PageHead title={t('title')}>{t('intro')}</PageHead>
      {me.data && !admin && <ReadOnlyNote />}
      {me.data && settings.data && agents.data ? (
        <Debates settings={settings.data} agents={alive(agents.data)} admin={admin} />
      ) : error ? (
        <LoadError
          error={error}
          retry={() => all.forEach((q) => void q.refetch())}
          busy={all.some((q) => q.isFetching)}
        />
      ) : (
        <DebatesSkeleton />
      )}
    </>
  );
}

function Debates({ settings, agents, admin }: { settings: Settings; agents: Agent[]; admin: boolean }) {
  const t = useT('models.debates');
  const rounds = useSettingField();
  const writer = useSettingField();
  const active = agents.filter((a) => a.enabled);
  const current = agents.find((a) => a.id === settings.synthesizer);
  const name = current?.name ?? t('firstAvailable');

  return (
    <>
      <SettingRow stack label={t('rounds')} mark={<SaveMark state={rounds.state} />} hint={t('roundsHint')}>
        <fieldset disabled={!admin} className="min-w-0">
          <RoundsPicker value={settings.debateRounds} onChange={(n) => void rounds.save({ debateRounds: n })} linked />
        </fieldset>
      </SettingRow>

      <SettingRow
        label={t('writer')}
        mark={<SaveMark state={writer.state} />}
        hint={
          current && !current.available ? (
            <span className="text-red">{t('writerOff', { name: current.name })}</span>
          ) : (
            t('writerHint')
          )
        }
      >
        {admin ? (
          <Menu
            align="end"
            trigger={
              <Select
                label={t('writer')}
                value={name}
                icon={current && <ActorAvatar kind="agent" id={current.id} size={18} />}
                className="@lg:w-56"
              />
            }
          >
            <MenuItem checked={!current} onSelect={() => current && void writer.save({ synthesizer: null })}>
              {t('firstAvailable')}
            </MenuItem>
            {active.map((a) => (
              <MenuItem
                key={a.id}
                icon={<ActorAvatar kind="agent" id={a.id} size={18} />}
                checked={a.id === current?.id}
                onSelect={() => a.id !== current?.id && void writer.save({ synthesizer: a.id })}
              >
                {a.name}
              </MenuItem>
            ))}
          </Menu>
        ) : (
          <p className="flex items-center gap-2 text-sm text-soft">
            {current && <ActorAvatar kind="agent" id={current.id} size={18} />}
            {name}
          </p>
        )}
      </SettingRow>
    </>
  );
}

/**
 * How many rounds, and what happens in each of them for the chosen number: told while choosing, not in a manual.
 * `linked`: the agents have a page to go to.
 */
export function RoundsPicker({
  value,
  onChange,
  linked,
}: {
  value: number;
  onChange: (n: number) => void;
  linked?: boolean;
}) {
  const t = useT('models.debates');
  const p = useT('models.providers');
  const { data } = useAgents();
  const name = useId();
  const agents = alive(data ?? []).filter((a) => a.available).length;
  const steps = [
    ...stepsOf(value).map((s) => ({
      kind: s.kind,
      when: s.from === s.to ? t('round', { n: s.from }) : t('roundRange', { from: s.from, to: s.to }),
    })),
    { kind: 'consensus' as const, when: t('after') },
  ];
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div role="radiogroup" aria-label={t('rounds')} className="inline-flex rounded-md bg-hover p-0.5">
          {Array.from({ length: MAX_ROUNDS }, (_, i) => i + 1).map((n) => (
            <label key={n} className="relative cursor-pointer has-disabled:cursor-default">
              <input
                type="radio"
                name={name}
                checked={value === n}
                onChange={() => onChange(n)}
                className="peer sr-only"
                aria-label={t('roundsCount', { count: n })}
              />
              <span className="flex h-7 w-9 items-center justify-center rounded-[5px] text-sm text-soft tabular-nums transition-colors duration-150 peer-checked:bg-paper peer-checked:font-[550] peer-checked:text-ink peer-checked:shadow-[0_0_0_1px_var(--color-line-strong)] peer-focus-visible:outline-2 peer-focus-visible:outline-blue peer-enabled:hover:text-ink pointer-coarse:h-10 pointer-coarse:w-11">
                {n}
              </span>
            </label>
          ))}
        </div>
        <p aria-live="polite" className="text-sm text-ink">
          {t('advice', { rounds: value })}
        </p>
      </div>
      <ol className="mt-4">
        <AnimatePresence initial={false}>
          {steps.map((s) => (
            <motion.li
              key={s.kind}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.24, ease: EASE }}
              className="overflow-hidden"
            >
              <div className="flex flex-col pb-3 text-[13px] @md:flex-row @md:gap-4">
                <span className="shrink-0 text-soft tabular-nums @md:w-28">{s.when}</span>
                <span className="min-w-0 max-w-[62ch]">
                  <span className="block font-[550] text-ink">{t(s.kind)}</span>
                  <span className="block text-soft">{t(`${s.kind}Text`)}</span>
                </span>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
      {data ? (
        <div aria-live="polite" className="border-t border-line pt-3 text-[13px] text-soft tabular-nums">
          <p className="max-w-[72ch]">
            {agents > 1 ? t('cost', { agents, calls: callsOf(agents, value) }) : t('costNone', { agents })}
          </p>
          {agents < 2 && linked && (
            <Link href="/settings/agents" className={cn(LINK, 'mt-1 inline-block')}>
              {p('seeAgents')}
            </Link>
          )}
        </div>
      ) : (
        <div className="border-t border-line pt-3">
          <Skeleton className="my-[2px] w-full max-w-md" />
        </div>
      )}
    </div>
  );
}

const DebatesSkeleton = () => (
  <div aria-busy>
    <div className="space-y-2 border-b border-line py-4">
      <Skeleton className="w-36" />
      <Skeleton className="h-3.5 w-72 max-w-full" />
      <Skeleton className="h-8 w-56" />
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex gap-4 pt-2">
          <Skeleton className="h-3.5 w-24 shrink-0" />
          <Skeleton className="h-9 w-full max-w-md" />
        </div>
      ))}
    </div>
    <div className="flex flex-col gap-2 py-4 @lg:min-h-[95px] @lg:flex-row @lg:items-center @lg:justify-between">
      <div className="space-y-2">
        <Skeleton className="w-36" />
        <Skeleton className="h-3.5 w-72 max-w-full" />
      </div>
      <Skeleton className="h-8 w-56" />
    </div>
  </div>
);
