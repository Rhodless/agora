'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { useLocale } from 'use-intl';
import { AuthColumn, AuthField, describe, FIELD_TEXT } from '@/components/auth/parts';
import { Down } from '@/components/shell/states';
import { Button, Input } from '@/components/ui/controls';
import { Flag } from '@/components/ui/display';
import { api, keys, useAgents, useInstance, useMail, useMe, useSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { setLocale, useT } from '@/lib/i18n';
import { navigate, useSearch } from '@/lib/router';
import { type Instance, type Locale, LOCALES, type Provider, type SignInMode } from '@/lib/types';
import { Agents, Debates, First, Mail, Models } from './configure';
import { How } from './how';
import { Nav, Page } from './page';
import { around, readSetupToken, resumeAt, type Step, stepAt } from './steps';
import { Who } from './who';

/** The step lives in the address: reloading keeps it, and so do the browser's own back and forward. */
function goTo(step: Step, token?: string | null, replace = false) {
  const query = new URLSearchParams({ step, ...(token && { token }) });
  navigate(`/setup?${query}`, { replace });
}

/** First run of an instance: its owner, its models, its agents, a first problem. */
export function Setup() {
  const instance = useInstance().data;
  const owned = !!instance && instance.setup !== 'owner';
  const me = useMe({ enabled: owned });
  const search = useSearch();
  const token = search.get('token');

  if (!instance || instance.setup === 'done') return null;
  if (!owned) return instance.needsSetupToken && !token ? <MissingToken refused={search.has('refused')} /> : <Flow instance={instance} wanted={search.get('step')} token={token} />;
  if (me.data) return me.data.role === 'admin' ? <Flow instance={instance} wanted={search.get('step')} token={null} /> : null;
  return me.isError ? <Down retry={() => me.refetch()} /> : null;
}

/** Someone else on the network must not claim the instance first. */
function MissingToken({ refused }: { refused: boolean }) {
  const t = useT('setup.token');
  const [value, setValue] = useState('');
  const [error, setError] = useState(refused ? t('refused') : null);
  return (
    <AuthColumn title={t('title')} lead={t('lead')}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const token = readSetupToken(value);
          // Refused before: the answers are still there, straight back to the step that sends them.
          return token ? goTo(refused ? 'who' : 'language', token, true) : setError(t('missing'));
        }}
        className="space-y-4"
      >
        <AuthField id="setup-token" label={t('label')} error={error}>
          <Input
            big autoFocus id="setup-token" autoComplete="off" autoCapitalize="none" spellCheck={false}
            value={value} aria-invalid={!!error || undefined} aria-describedby={describe(error && 'setup-token-error')}
            onChange={(e) => (setValue(e.target.value), setError(null))}
            className={cn(FIELD_TEXT, 'font-mono')}
          />
        </AuthField>
        <Button type="submit" variant="primary" size="lg" className="w-full">{t('open')}</Button>
      </form>
    </AuthColumn>
  );
}

function Flow({ instance, wanted, token }: { instance: Instance; wanted: string | null; token: string | null }) {
  const t = useT('setup');
  const stage = instance.setup;
  const [mode, setMode] = useState<SignInMode>(instance.needsSetupToken ? 'email' : 'none');
  const team = (stage === 'owner' ? mode : instance.signIn.mode) === 'email';
  const step = stepAt(wanted, stage, team);
  const at = step && around(step, stage, team);
  const index = at?.index ?? 0;
  const detection = useDetection(stage === 'configure');

  // The direction is read while rendering: the step that leaves must already know which way to go.
  const [last, setLast] = useState({ index, dir: 1 });
  if (at && index !== last.index) setLast({ index, dir: index > last.index ? 1 : -1 });
  const nav = useMemo(() => {
    const back = at?.back;
    return { dir: last.dir, back: back ? () => goTo(back, token) : undefined };
  }, [at?.back, last.dir, token]);

  useEffect(() => {
    document.title = `${t('documentTitle')} · Agora`;
  }, [t]);

  if (!step || !at) return <Resume team={team} />;
  const next = () => at.next && goTo(at.next, token);

  return (
    <main className="flex h-dvh flex-col overflow-hidden">
      <div role="progressbar" aria-valuemin={1} aria-valuemax={at.total} aria-valuenow={index + 1} aria-label={t('progress', { step: index + 1, total: at.total })} className="h-0.5 shrink-0 bg-hover">
        <motion.div initial={false} animate={{ scaleX: (index + 1) / at.total }} className="h-full origin-left bg-blue" />
      </div>
      <Nav value={nav}>
        <AnimatePresence mode="wait" custom={last.dir}>
          {step === 'language' && <Language key="language" next={next} />}
          {step === 'how' && <How key="how" next={next} />}
          {step === 'who' && (
            <Who
              key="who"
              mode={mode}
              onMode={setMode}
              token={token}
              exposed={instance.needsSetupToken}
              // The way back is closed now: the steps before it leave the history too.
              done={(nowTeam) => goTo(nowTeam ? 'mail' : 'models', null, true)}
              refused={() => navigate('/setup?refused=1', { replace: true })}
            />
          )}
          {step === 'mail' && <Mail key="mail" next={next} join={instance.signIn.join} />}
          {step === 'models' && <Models key="models" next={next} {...detection} />}
          {step === 'agents' && <Agents key="agents" next={next} {...detection} />}
          {step === 'debates' && <Debates key="debates" next={next} />}
          {step === 'first' && <First key="first" />}
        </AnimatePresence>
      </Nav>
    </main>
  );
}

/** Reads what the server kept to come back at the right step. */
function Resume({ team }: { team: boolean }) {
  const agents = useAgents();
  const settings = useSettings();
  const mail = useMail();
  const all = [agents, settings, mail];
  const failed = all.some((q) => q.isError && q.data === undefined);
  const step =
    agents.data && settings.data && mail.data !== undefined
      ? resumeAt({ team, mail: !!mail.data, agents: agents.data.length > 0, context: !!settings.data.context })
      : null;
  useEffect(() => {
    if (step) goTo(step, null, true);
  }, [step]);
  return failed ? <Down retry={() => Promise.all(all.map((q) => q.refetch()))} /> : null;
}

export interface Detection {
  providers: Provider[];
  /** At least one provider has not answered yet. */
  checking: boolean;
}

/** Asks every provider for its state once, as soon as there is an owner, and follows the answers: most have come in when their step opens. */
function useDetection(enabled: boolean): Detection {
  const qc = useQueryClient();
  const sweep = useQuery({
    queryKey: ['setup', 'detection'],
    queryFn: async () => {
      await api('/providers/refresh', { body: {} });
      await qc.invalidateQueries({ queryKey: keys.providers });
      return true;
    },
    enabled, retry: false, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const unchecked = (l: Provider[] | undefined) => !!l?.some((p) => p.state === 'unchecked');
  const list = useQuery({
    queryKey: keys.providers,
    queryFn: () => api<Provider[]>('/providers'),
    enabled,
    refetchInterval: (q) => (sweep.isFetching || unchecked(q.state.data) ? 1500 : false),
  });
  return { providers: list.data ?? [], checking: list.isPending || sweep.isFetching || unchecked(list.data) };
}

function Language({ next }: { next: () => void }) {
  const t = useT('setup.language');
  const qc = useQueryClient();
  const locale = useLocale();
  // The dot moves at once, the words follow when they are loaded.
  const [picked, setPicked] = useState(locale);
  const pick = (l: Locale) => {
    setPicked(l);
    void setLocale(l);
    // The app falls back on the language of the instance as soon as there is an owner.
    qc.setQueryData<Instance>(keys.instance, (i) => i && { ...i, locale: l });
  };
  // The guess counts as a choice when nobody touches it.
  useEffect(() => void qc.setQueryData<Instance>(keys.instance, (i) => i && { ...i, locale }), [qc, locale]);

  return (
    <Page form title={t('title')} lead={t('lead')} next={{ run: next }}>
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">{t('legend')}</legend>
        {(Object.keys(LOCALES) as Locale[]).map((l) => (
          <label
            key={l}
            lang={l}
            className="flex h-12 items-center gap-3 rounded-md px-3.5 text-[15px] shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover has-checked:bg-blue-wash has-checked:shadow-[inset_0_0_0_1px_var(--color-blue)] has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-blue"
          >
            <input type="radio" name="locale" checked={picked === l} autoFocus={l === locale} onChange={() => pick(l)} className="size-4 shrink-0 accent-blue outline-none" />
            <Flag locale={l} size={22} />
            {LOCALES[l]}
          </label>
        ))}
      </fieldset>
    </Page>
  );
}
