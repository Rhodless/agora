'use client';

import { CaretDownIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { AgentsPanel } from '@/components/models/agents';
import { RoundsPicker } from '@/components/models/debates';
import { ProvidersPanel } from '@/components/models/providers';
import { alive } from '@/components/models/util';
import { MailForm } from '@/components/settings/mail-form';
import { Button, Switch, Textarea } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import {
  api,
  keys,
  useAgents,
  useCreateProblem,
  useFinishSetup,
  useMail,
  usePatchSettings,
  useSettings,
} from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import { navigate } from '@/lib/router';
import { type Agent, ALL_AGENTS, type Instance, type JoinPolicy, type Message, type Settings } from '@/lib/types';
import { useQuestion } from './how';
import { Aside, Fold, forget, StepPage, useAnswer } from './page';
import type { Detection } from './setup';
import { missingAgents } from './steps';

type StepProps = { next: () => void };

const MAIL = 'setup-mail';

export function MailStep({ next, join }: StepProps & { join: JoinPolicy }) {
  const t = useT('setup.mail');
  const c = useT('common');
  const mail = useMail();
  const [{ dirty, saving }, setState] = useState({ dirty: false, saving: false });
  const ready = !!mail.data;
  const saved = useRef(false);
  // The test comes below the form, often out of sight.
  useEffect(() => {
    if (ready && saved.current)
      document.getElementById(MAIL)?.nextElementSibling?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [ready]);
  return (
    <StepPage
      title={t('title')}
      lead={t('lead')}
      // Saving stays here: the test appears, and a wrong password is better found now.
      next={
        dirty
          ? { label: c('save'), submits: MAIL, loading: saving }
          : { label: ready ? undefined : t('skip'), quiet: !ready, run: next }
      }
      skip={dirty ? { label: t('skip'), run: next } : undefined}
    >
      {join === 'domain' && !ready && !mail.isPending && <Aside className="mb-5">{t('domainNeedsMail')}</Aside>}
      <MailForm onSaved={() => (saved.current = true)} outside={{ id: MAIL, onState: setState }} />
    </StepPage>
  );
}

/** Long enough for slow tools, short enough not to hold anyone back. */
const PATIENCE = 12_000;
/** One set of agents at a time: two at once could give a provider two agents. */
let seeding: Promise<unknown> = Promise.resolve();

/** Models, and the agents that speak through them: an agent appears as soon as its provider answers. */
export function ModelsStep({ next, providers, checking }: StepProps & Detection) {
  const t = useT('setup');
  const m = useT('models');
  const c = useT('common');
  const qc = useQueryClient();
  const agents = useAgents();
  const [late, setLate] = useState(false);
  const [editing, setEditing] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), PATIENCE);
    return () => clearTimeout(timer);
  }, []);

  // A query rather than a mutation: it runs once for a given set of providers, however many times the step opens.
  const answering = providers.filter((p) => p.state === 'ok');
  const seed = useQuery({
    queryKey: [
      'setup',
      'agents',
      answering
        .map((p) => p.id)
        .sort()
        .join(),
    ],
    queryFn: () => {
      const turn = seeding.then(async () => {
        const roles = {
          simple: m('ideas.simple'),
          risks: m('ideas.risks'),
          critic: (name: string) => t('agents.critic', { name }),
        };
        try {
          for (const agent of missingAgents(await api<Agent[]>('/agents'), answering, roles))
            await api<Agent>('/agents', { body: agent });
        } finally {
          await qc.invalidateQueries({ queryKey: keys.agents });
        }
        return true;
      });
      seeding = turn.catch(() => {});
      return turn;
    },
    enabled: !checking || late,
    placeholderData: (done) => done,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const list = alive(agents.data ?? []);
  const waiting = seed.isPending || agents.isPending;
  const alone = !waiting && !seed.error && list.length > 0 && list.filter((a) => a.enabled).length < 2;

  return (
    <StepPage title={t('models.title')} lead={t('models.lead')} next={{ run: next, disabled: waiting }}>
      <ProvidersPanel compact />
      {!waiting && !answering.length && !list.length ? (
        <Aside className="mt-6">{t('models.none')}</Aside>
      ) : (
        <section className="mt-9">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-line pb-3">
            <div className="min-w-0 flex-1 basis-72">
              <h2 ref={heading} tabIndex={-1} className="text-[15px] font-semibold outline-none">
                {t('agents.title')}
              </h2>
              <p role="status" className="mt-0.5 text-[13px] text-pretty text-soft">
                {waiting ? t('agents.waiting') : t('agents.lead')}
              </p>
            </div>
            {!waiting && !editing && list.length > 0 && (
              // The button leaves: the focus goes to what it opened.
              <Button size="sm" onClick={() => (setEditing(true), heading.current?.focus())}>
                {t('agents.edit')}
              </Button>
            )}
          </div>
          {seed.error && (
            <div
              role="alert"
              className="mt-4 flex flex-wrap items-center gap-3 rounded-md bg-red-wash px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1">{seed.error.message}</span>
              <Button size="sm" loading={seed.isFetching} onClick={() => void seed.refetch()}>
                {c('retry')}
              </Button>
            </div>
          )}
          {waiting ? (
            <div aria-busy>
              {[0, 1].map((i) => (
                <div key={i} className="flex h-14 items-center gap-3 border-b border-line last:border-b-0">
                  <Skeleton className="size-8 shrink-0 rounded-md" />
                  <div className="flex-1 space-y-1.5">
                    <Skeleton className="w-24" />
                    <Skeleton className="h-3.5 w-48 max-w-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : editing || !list.length ? (
            // Its first line is the rule above.
            <div className="-mt-px animate-fade">
              <AgentsPanel compact />
            </div>
          ) : (
            <ul className="animate-fade">
              {list.map((a) => (
                <li key={a.id} className="flex min-h-14 items-center gap-3 border-b border-line py-2 last:border-b-0">
                  <ActorAvatar kind="agent" id={a.id} size={32} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-[550]">{a.name}</p>
                    <p className="truncate text-[13px] text-soft">
                      {a.instructions || providers.find((p) => p.id === a.providerId)?.label}
                    </p>
                  </div>
                  {!a.enabled && <span className="text-[13px] text-soft">{m('agents.off')}</span>}
                </li>
              ))}
            </ul>
          )}
          {alone && <Aside className="mt-4">{t('agents.one')}</Aside>}
        </section>
      )}
    </StepPage>
  );
}

const MAX_CONTEXT = 8000;

/**
 * What every debate follows. The values are good as they are, so they stay folded, and are saved with the first
 * problem.
 */
function useDebateDraft() {
  const settings = useSettings().data;
  const save = usePatchSettings();
  const [draft, setDraft] = useAnswer<Partial<Settings>>('debates', {});
  return {
    now: settings && { ...settings, ...draft },
    set: (d: Partial<Settings>) => setDraft({ ...draft, ...d }),
    save: async () => {
      if (!Object.keys(draft).length) return;
      await save.mutateAsync({ ...draft, ...(draft.context !== undefined && { context: draft.context.trim() }) });
      setDraft({});
    },
  };
}

function DebateSettings({ now, set, able }: { now: Settings; set: (d: Partial<Settings>) => void; able: Agent[] }) {
  const t = useT('setup.debates');
  const m = useT('models.debates');
  const writer = able.find((a) => a.id === now.synthesizer);
  const hint = useId();
  return (
    <div className="mt-4 animate-fade border-b border-line">
      {able.length > 1 && (
        <Fold title={t('title')} value={m('roundsCount', { count: now.debateRounds })}>
          <p className="mb-4 text-[13px] text-pretty text-soft">{t('lead')}</p>
          <RoundsPicker value={now.debateRounds} onChange={(debateRounds) => set({ debateRounds })} />
          <h3 className="mt-6 text-sm font-[550]">{t('writer')}</h3>
          <p className="mt-0.5 mb-2.5 text-[13px] text-pretty text-soft">{t('writerHint')}</p>
          <Menu
            trigger={
              <Button
                aria-label={t('writerNow', { name: writer?.name ?? t('writerAuto') })}
                className="max-w-full font-[400]"
              >
                {writer && <ActorAvatar kind="agent" id={writer.id} size={18} />}
                <span className="truncate">{writer?.name ?? t('writerAuto')}</span>
                <CaretDownIcon size={12} weight="bold" className="shrink-0 text-icon" />
              </Button>
            }
          >
            <MenuItem checked={!writer} onSelect={() => set({ synthesizer: null })}>
              {t('writerAuto')}
            </MenuItem>
            <MenuSeparator />
            {able.map((a) => (
              <MenuItem
                key={a.id}
                icon={<ActorAvatar kind="agent" id={a.id} size={18} />}
                checked={a.id === writer?.id}
                onSelect={() => set({ synthesizer: a.id })}
              >
                {a.name}
              </MenuItem>
            ))}
          </Menu>
        </Fold>
      )}
      <Fold title={t('context')} value={now.context.trim() || t('optional')}>
        <p id={hint} className="mb-2.5 text-[13px] text-pretty text-soft">
          {t('contextHint')}
        </p>
        <Textarea
          aria-label={t('context')}
          aria-describedby={hint}
          value={now.context}
          maxLength={MAX_CONTEXT}
          placeholder={t('contextPlaceholder')}
          onChange={(e) => set({ context: e.target.value })}
          className="min-h-36 px-3 py-2.5"
        />
      </Fold>
    </div>
  );
}

const EXAMPLES = ['example1', 'example2', 'example3'] as const;

export function FirstStep() {
  const t = useT('setup.first');
  const qc = useQueryClient();
  const agents = useAgents();
  const create = useCreateProblem();
  const finish = useFinishSetup();
  const field = useId();
  const [asked] = useQuestion();
  const [title, setTitle] = useAnswer('first', asked);
  const [missing, setMissing] = useState(false);
  const [wanted, setWanted] = useAnswer('debate', true);
  const [busy, setBusy] = useState<'create' | 'explore' | null>(null);
  // What is already done is not done twice when the end fails and is tried again.
  const made = useRef<{ id: string; title: string; asked: string | null } | null>(null);
  const settings = useDebateDraft();

  const able = alive(agents.data ?? []).filter((a) => a.enabled && a.available);
  const debate = wanted && able.length > 0;

  const leave = async (to: string) => {
    await finish.mutateAsync();
    forget();
    // Before moving: the app would send an unfinished instance back here.
    qc.setQueryData<Instance>(keys.instance, (i) => i && { ...i, setup: 'done' });
    navigate(to, { replace: true });
  };

  const start = async () => {
    const text = title.trim();
    if (!text) {
      setMissing(true);
      return document.getElementById(field)?.focus();
    }
    setBusy('create');
    try {
      // Before the debate, which follows them.
      await settings.save();
      if (made.current?.title !== text)
        made.current = { id: (await create.mutateAsync({ title: text })).id, title: text, asked: null };
      const p = made.current;
      if (debate && !p.asked) {
        const body = { text: t('kickoff', { agents: `<@${ALL_AGENTS}>` }), threadId: null };
        // The problem exists: without its debate, it is still the right place to land.
        await api<Message>(`/problems/${p.id}/messages`, { body }).then(
          (m) => (p.asked = m.id),
          () => toast.error(t('debateFailed')),
        );
        // The live events only start in the app: the page reads there what the debate has changed since.
        void qc.invalidateQueries({ queryKey: keys.problem(p.id) });
      }
      // The link to a message shows the conversation at every width: on a phone, the page alone would hide the debate.
      await leave(`/p/${p.id}${p.asked ? `?message=${p.asked}` : ''}`);
    } catch {
      setBusy(null); // The toast has said why.
    }
  };

  const explore = async () => {
    setBusy('explore');
    await settings
      .save()
      .then(() => leave('/'))
      .catch(() => setBusy(null));
  };

  const offer = able.length > 1 ? t('debate') : t('ask', { name: able[0]?.name ?? '' });
  const pick = (text: string) => {
    setTitle(text);
    setMissing(false);
    document.getElementById(field)?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || isComposing(e)) return;
    e.preventDefault();
    if (!busy) void start();
  };

  return (
    <StepPage
      title={t('title')}
      lead={t('lead')}
      next={{
        label: debate ? (able.length > 1 ? t('createDebate') : t('createAsk')) : t('create'),
        run: () => void start(),
        loading: busy === 'create',
        disabled: agents.isPending,
      }}
      skip={{ label: t('explore'), run: () => void explore(), loading: busy === 'explore' }}
    >
      <label htmlFor={field} className="mb-1 block text-[13px] font-[550]">
        {t('label')}
      </label>
      <Textarea
        id={field}
        autoFocus
        rows={2}
        maxLength={300}
        value={title}
        placeholder={t('placeholder')}
        onKeyDown={onKeyDown}
        aria-invalid={missing || undefined}
        aria-describedby={missing ? `${field}-error` : undefined}
        onChange={(e) => (setTitle(e.target.value.replace(/\n/g, ' ')), setMissing(false))}
        className="px-3 py-2.5 text-base sm:text-[15px]"
      />
      {missing && (
        <p id={`${field}-error`} role="alert" className="mt-1 text-[13px] text-red">
          {t('missing')}
        </p>
      )}

      <p className="mt-5 text-[13px] text-soft">{t('examples')}</p>
      <ul className="mt-1 -ml-2">
        {EXAMPLES.map((k) => (
          <li key={k}>
            <button
              type="button"
              onClick={() => pick(t(k))}
              className="w-full rounded-md px-2 py-1.5 text-left text-[15px] text-pretty transition-colors duration-100 hover:bg-hover active:bg-active pointer-coarse:py-2.5"
            >
              {t(k)}
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-6 min-h-16 border-t border-line pt-4">
        {agents.isPending ? (
          <div className="space-y-2">
            <Skeleton className="w-44" />
            <Skeleton className="h-3.5 w-72 max-w-full" />
          </div>
        ) : able.length ? (
          <div className="flex items-start justify-between gap-6">
            <div className="min-w-0">
              <p className="text-sm font-[550]">{offer}</p>
              <p className="mt-0.5 text-[13px] text-pretty text-soft">
                {able.length > 1 ? t('debateHint', { count: able.length }) : t('askHint')}
              </p>
            </div>
            <Switch label={offer} checked={wanted} onCheckedChange={setWanted} />
          </div>
        ) : (
          <p className="text-sm text-pretty text-soft">{t('noAgents')}</p>
        )}
      </div>
      {debate && settings.now && <DebateSettings now={settings.now} set={settings.set} able={able} />}
    </StepPage>
  );
}
