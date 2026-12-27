'use client';

import { CaretDownIcon } from '@phosphor-icons/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { AgentsPanel } from '@/components/models/agents';
import { RoundsPicker } from '@/components/models/debates';
import { ProvidersPanel } from '@/components/models/providers';
import { alive } from '@/components/models/util';
import { MailForm } from '@/components/settings/mail-form';
import { LoadError } from '@/components/settings/parts';
import { Button, Switch, Textarea } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { api, keys, useAgents, useCreateProblem, useFinishSetup, useMail, usePatchSettings, useSettings } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { navigate } from '@/lib/router';
import { type Agent, ALL_AGENTS, type Instance, type JoinPolicy, type Message, type Settings } from '@/lib/types';
import { useQuestion } from './how';
import { Aside, Page, useKept } from './page';
import type { Detection } from './setup';
import { proposeAgents } from './steps';

type StepProps = { next: () => void };

export function Mail({ next, join }: StepProps & { join: JoinPolicy }) {
  const t = useT('setup.mail');
  const mail = useMail();
  const ready = !!mail.data;
  return (
    <Page title={t('title')} lead={t('lead')} next={{ label: ready ? undefined : t('skip'), quiet: !ready, run: next }}>
      {join === 'domain' && !ready && !mail.isPending && <Aside className="mb-5">{t('domainNeedsMail')}</Aside>}
      <MailForm />
    </Page>
  );
}

export function Models({ next, providers, checking }: StepProps & Detection) {
  const t = useT('setup.models');
  const none = !checking && !providers.some((p) => p.state === 'ok');
  return (
    <Page title={t('title')} lead={t('lead')} next={{ run: next }}>
      <ProvidersPanel compact />
      {none && <Aside className="mt-4">{t('none')}</Aside>}
    </Page>
  );
}

/** Long enough for slow tools, short enough not to hold anyone back. */
const PATIENCE = 12_000;

export function Agents({ next, providers, checking }: StepProps & Detection) {
  const t = useT('setup.agents');
  const c = useT('common');
  const qc = useQueryClient();
  const agents = useAgents();
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), PATIENCE);
    return () => clearTimeout(timer);
  }, []);

  // A query rather than a mutation: it runs once for a given set of providers, however many times the step opens.
  // Coming back with a first provider connected proposes its agent.
  const answering = providers.filter((p) => p.state === 'ok');
  const seed = useQuery({
    queryKey: ['setup', 'agents', answering.map((p) => p.id).sort().join()],
    queryFn: async () => {
      // Deleted agents count: whoever emptied the list does not want these back.
      if ((await api<Agent[]>('/agents')).length) return true;
      try {
        for (const agent of proposeAgents(answering)) await api<Agent>('/agents', { body: agent });
      } finally {
        await qc.invalidateQueries({ queryKey: keys.agents });
      }
      return true;
    },
    enabled: !checking || late, placeholderData: (done) => done, retry: false, staleTime: Infinity, gcTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const list = alive(agents.data ?? []);
  const waiting = seed.isPending;

  return (
    <Page title={t('title')} lead={t('lead')} next={{ run: next, disabled: waiting }}>
      {waiting ? (
        <div aria-busy>
          <p role="status" className="text-sm text-soft">{t('waiting')}</p>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 border-b border-line py-3.5 last:border-b-0">
              <Skeleton className="size-8 shrink-0 rounded-md" />
              <div className="flex-1 space-y-2">
                <Skeleton className="w-28" />
                <Skeleton className="h-3.5 w-52 max-w-full" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="animate-fade">
          {seed.error && (
            <div role="alert" className="mb-4 flex flex-wrap items-center gap-3 rounded-md bg-red-wash px-3 py-2 text-sm">
              <span className="min-w-0 flex-1">{seed.error.message}</span>
              <Button size="sm" loading={seed.isFetching} onClick={() => void seed.refetch()}>{c('retry')}</Button>
            </div>
          )}
          <AgentsPanel compact />
          {agents.data && list.length < 2 && !seed.error && <Aside className="mt-4">{list.length ? t('one') : answering.length ? t('none') : t('noModel')}</Aside>}
        </div>
      )}
    </Page>
  );
}

const MAX_CONTEXT = 8000;

export function Debates({ next }: StepProps) {
  const t = useT('setup.debates');
  const settings = useSettings();
  const agents = useAgents();
  const save = usePatchSettings();
  const [draft, setDraft] = useKept<Partial<Settings>>('debates', {});
  const now = settings.data && { ...settings.data, ...draft };
  const active = alive(agents.data ?? []).filter((a) => a.enabled);
  const writer = active.find((a) => a.id === now?.synthesizer);
  const context = useId();
  const failed = [settings, agents].find((q) => q.error && !q.data);

  const submit = async () => {
    if (Object.keys(draft).length) {
      // The toast has said why: the step stays, with everything typed.
      try {
        await save.mutateAsync({ ...draft, ...(draft.context !== undefined && { context: draft.context.trim() }) });
      } catch {
        return;
      }
      setDraft({});
    }
    next();
  };

  return (
    <Page title={t('title')} lead={t('lead')} next={{ run: () => void submit(), loading: save.isPending }}>
      {failed ? (
        <LoadError error={failed.error!} busy={failed.isFetching} retry={() => void failed.refetch()} />
      ) : !now || !agents.data ? (
        <div aria-busy className="space-y-8">
          {['h-20', 'h-8 w-52', 'h-32'].map((c) => (
            <div key={c} className="space-y-2">
              <Skeleton className="w-36" />
              <Skeleton className={c} />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-8">
          <Part title={t('rounds')}>
            <RoundsPicker value={now.debateRounds} onChange={(debateRounds) => setDraft({ ...draft, debateRounds })} />
          </Part>
          <Part title={t('writer')} hint={t('writerHint')}>
            <Menu
              trigger={
                <Button aria-label={t('writerNow', { name: writer?.name ?? t('writerAuto') })} className="max-w-full font-[400]">
                  {writer && <ActorAvatar kind="agent" id={writer.id} size={18} />}
                  <span className="truncate">{writer?.name ?? t('writerAuto')}</span>
                  <CaretDownIcon size={12} weight="bold" className="shrink-0 text-faint" />
                </Button>
              }
            >
              <MenuItem checked={!writer} onSelect={() => setDraft({ ...draft, synthesizer: null })}>{t('writerAuto')}</MenuItem>
              {active.length > 0 && <MenuSeparator />}
              {active.map((a) => (
                <MenuItem key={a.id} icon={<ActorAvatar kind="agent" id={a.id} size={18} />} checked={a.id === writer?.id} onSelect={() => setDraft({ ...draft, synthesizer: a.id })}>
                  {a.name}
                </MenuItem>
              ))}
            </Menu>
          </Part>
          <Part title={<label htmlFor={context}>{t('context')}</label>} hint={t('contextHint')}>
            <Textarea
              id={context} value={now.context} maxLength={MAX_CONTEXT} placeholder={t('contextPlaceholder')}
              onChange={(e) => setDraft({ ...draft, context: e.target.value })}
              className="min-h-36 px-3 py-2.5"
            />
          </Part>
        </div>
      )}
    </Page>
  );
}

const Part = ({ title, hint, children }: { title: ReactNode; hint?: string; children: ReactNode }) => (
  <section>
    <h2 className="text-sm font-[550]">{title}</h2>
    {hint && <p className="mt-0.5 text-[13px] text-pretty text-soft">{hint}</p>}
    <div className="mt-2.5">{children}</div>
  </section>
);

const EXAMPLES = ['example1', 'example2', 'example3'] as const;

export function First() {
  const t = useT('setup.first');
  const qc = useQueryClient();
  const agents = useAgents();
  const create = useCreateProblem();
  const finish = useFinishSetup();
  const field = useId();
  const [asked] = useQuestion();
  const [title, setTitle] = useKept('first', asked);
  const [missing, setMissing] = useState(false);
  const [wanted, setWanted] = useKept('debate', true);
  const [busy, setBusy] = useState<'create' | 'explore' | null>(null);
  // What is already done is not done twice when the end fails and is tried again.
  const made = useRef<{ id: string; title: string; asked: boolean } | null>(null);

  const able = alive(agents.data ?? []).filter((a) => a.enabled && a.available);
  const debate = wanted && able.length > 0;

  const leave = async (to: string) => {
    await finish.mutateAsync();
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
      if (made.current?.title !== text) made.current = { id: (await create.mutateAsync({ title: text })).id, title: text, asked: false };
      const p = made.current;
      if (debate && !p.asked) {
        const body = { text: t('kickoff', { agents: `<@${ALL_AGENTS}>` }), threadId: null };
        // The problem exists: without its debate, it is still the right place to land.
        await api<Message>(`/problems/${p.id}/messages`, { body }).then(() => (p.asked = true), () => toast.error(t('debateFailed')));
      }
      await leave(`/p/${p.id}${p.asked ? '?view=split' : ''}`);
    } catch {
      setBusy(null); // The toast has said why.
    }
  };

  const explore = async () => {
    setBusy('explore');
    await leave('/').catch(() => setBusy(null));
  };

  const pick = (text: string) => {
    setTitle(text);
    setMissing(false);
    document.getElementById(field)?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (!busy) void start();
  };

  return (
    <Page
      title={t('title')}
      lead={t('lead')}
      next={{ label: debate ? (able.length > 1 ? t('createDebate') : t('createAsk')) : t('create'), run: () => void start(), loading: busy === 'create', disabled: agents.isPending }}
      skip={{ label: t('explore'), run: () => void explore(), loading: busy === 'explore' }}
    >
      <label htmlFor={field} className="mb-1 block text-[13px] font-[550]">{t('label')}</label>
      <Textarea
        id={field} autoFocus rows={2} maxLength={300} value={title} placeholder={t('placeholder')} onKeyDown={onKeyDown}
        aria-invalid={missing || undefined} aria-describedby={missing ? `${field}-error` : undefined}
        onChange={(e) => (setTitle(e.target.value.replace(/\n/g, ' ')), setMissing(false))}
        className="px-3 py-2.5 text-base sm:text-[15px]"
      />
      {missing && <p id={`${field}-error`} role="alert" className="mt-1 text-[13px] text-red">{t('missing')}</p>}

      <p className="mt-5 text-[13px] text-soft">{t('examples')}</p>
      <ul className="mt-1 -ml-2">
        {EXAMPLES.map((k) => (
          <li key={k}>
            <button type="button" onClick={() => pick(t(k))} className="w-full rounded-md px-2 py-1.5 text-left text-[15px] text-pretty transition-colors duration-100 hover:bg-hover active:bg-active pointer-coarse:py-2.5">{t(k)}</button>
          </li>
        ))}
      </ul>

      <div className="mt-6 min-h-16 border-t border-line pt-4">
        {agents.isPending ? (
          <div className="space-y-2"><Skeleton className="w-44" /><Skeleton className="h-3.5 w-72 max-w-full" /></div>
        ) : able.length ? (
          <div className="flex items-start justify-between gap-6">
            <div className="min-w-0">
              <p className="text-sm font-[550]">{able.length > 1 ? t('debate') : t('ask', { name: able[0].name })}</p>
              <p className="mt-0.5 text-[13px] text-pretty text-soft">{able.length > 1 ? t('debateHint', { count: able.length }) : t('askHint')}</p>
            </div>
            <Switch label={able.length > 1 ? t('debate') : t('ask', { name: able[0].name })} checked={wanted} onCheckedChange={setWanted} />
          </div>
        ) : (
          <p className="text-sm text-pretty text-soft">{t('noAgents')}</p>
        )}
      </div>
    </Page>
  );
}
