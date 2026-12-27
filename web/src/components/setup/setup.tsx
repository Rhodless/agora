'use client';

import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { AuthColumn, AuthField, describe, FIELD_TEXT } from '@/components/auth/parts';
import { Down } from '@/components/shell/states';
import { Button, Input } from '@/components/ui/controls';
import { Flag } from '@/components/ui/display';
import { ApiError, api, keys, useAgents, useInstance, useMail, useMe } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { setLocale, useT } from '@/lib/i18n';
import { navigate, useSearchParams } from '@/lib/router';
import { type Instance, LOCALES, type Locale, type Provider, type SignInMode } from '@/lib/types';
import { FirstStep, MailStep, ModelsStep } from './configure';
import { HowStep } from './how';
import { Nav, StepPage, useAnswer } from './page';
import { around, readSetupToken, resumeAt, stepAt } from './steps';
import { WhoStep } from './who';

/** The step lives in the address: reloading keeps it, and so do the browser's own back and forward. */
function goTo(step: string, token?: string | null, replace = false) {
  const query = new URLSearchParams({ step, ...(token && { token }) });
  navigate(`/setup?${query}`, { replace });
}

/** Whether the server accepts this setup code. Asked once for each code. */
const checkToken = (token: string) =>
  queryOptions({
    queryKey: ['setup', 'token', token],
    queryFn: () => api('/setup/token', { body: { token } }).then(() => true),
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
const isRefused = (e: unknown) => e instanceof ApiError && e.note.code === 'setup_token_refused';

/** First run of an instance: its owner, its models, its agents, a first problem. */
export function Setup() {
  const instance = useInstance().data;
  const owned = !!instance && instance.setup !== 'owner';
  const me = useMe({ enabled: owned });
  const search = useSearchParams();
  const token = search.get('token');
  const wanted = search.get('step');
  // A code already in the address: an old link is refused here, not after three steps.
  const locked = instance?.setup === 'owner' && instance.needsSetupToken;
  const check = useQuery({ ...checkToken(token ?? ''), enabled: locked && !!token });

  if (!instance || instance.setup === 'done') return null;
  if (locked && (!token || isRefused(check.error)))
    return <MissingToken refused={!!token || search.has('refused')} step={wanted ?? 'language'} />;
  if (locked && check.isPending) return null;
  if (!owned) return <Flow instance={instance} wanted={wanted} token={token} />;
  if (me.data) return me.data.role === 'admin' ? <Flow instance={instance} wanted={wanted} token={null} /> : null;
  return me.isError ? <Down retry={() => me.refetch()} /> : null;
}

/** Someone else on the network must not claim the instance first. */
function MissingToken({
  refused,
  step,
}: {
  refused: boolean;
  /** Where the person was going: the answers are still there. */
  step: string;
}) {
  const t = useT('setup.token');
  const qc = useQueryClient();
  const [checking, setChecking] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState(refused ? t('refused') : null);
  const field = useRef<HTMLInputElement>(null);
  const refuse = (why: string) => {
    setError(why);
    field.current?.select();
  };
  const submit = async () => {
    const token = readSetupToken(value);
    if (!token) return refuse(t('missing'));
    setChecking(true);
    try {
      // Asked again even if this code was good before: a restart of the server makes a new one.
      await qc.fetchQuery({ ...checkToken(token), staleTime: 0 });
      goTo(step, token, true);
    } catch (e) {
      refuse(isRefused(e) ? t('refused') : (e as Error).message);
    }
    setChecking(false);
  };
  return (
    <AuthColumn title={t('title')} lead={t('lead')}>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!checking) void submit();
        }}
        className="space-y-4"
      >
        <AuthField id="setup-token" label={t('label')} error={error}>
          <Input
            big
            autoFocus
            ref={field}
            id="setup-token"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={value}
            aria-invalid={!!error || undefined}
            aria-describedby={describe(error && 'setup-token-error')}
            onChange={(e) => (setValue(e.target.value), setError(null))}
            className={cn(FIELD_TEXT, 'font-mono')}
          />
        </AuthField>
        <Button type="submit" variant="primary" size="lg" loading={checking} className="w-full">
          {t('open')}
        </Button>
      </form>
    </AuthColumn>
  );
}

function Flow({ instance, wanted, token }: { instance: Instance; wanted: string | null; token: string | null }) {
  const t = useT('setup');
  const stage = instance.setup;
  const [chosen, setMode] = useAnswer<SignInMode>('mode', instance.needsSetupToken ? 'email' : 'none');
  const mode = instance.openAllowed ? chosen : 'email';
  const team = (stage === 'owner' ? mode : instance.signIn.mode) === 'email';
  const step = stepAt(wanted, stage, team);
  const at = step && around(step, stage, team);
  const index = at?.index ?? 0;
  const detection = useDetection(stage === 'configure');

  // The direction is read while rendering: the step that leaves must already know which way to go.
  const [last, setLast] = useState({ index, dir: 1 });
  if (at && index !== last.index) setLast({ index, dir: index > last.index ? 1 : -1 });
  // Without motion, the steps only fade.
  const dir = useReducedMotion() ? 0 : last.dir;
  const nav = useMemo(() => {
    const back = at?.back;
    return { dir, back: back ? () => goTo(back, token) : undefined };
  }, [at?.back, dir, token]);

  useEffect(() => {
    document.title = `${t('documentTitle')} · Agora`;
  }, [t]);

  if (!step || !at) return <Resume team={team} />;
  const next = () => at.next && goTo(at.next, token);

  return (
    <main className="flex h-dvh flex-col overflow-hidden">
      <div
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={at.total}
        aria-valuenow={index + 1}
        aria-label={t('progress', { step: index + 1, total: at.total })}
        className="h-0.5 shrink-0 bg-hover"
      >
        <motion.div
          initial={false}
          animate={{ scaleX: (index + 1) / at.total }}
          className="h-full origin-left bg-blue"
        />
      </div>
      <Nav value={nav}>
        <AnimatePresence mode="wait" custom={dir}>
          {step === 'language' && <LanguageStep key="language" next={next} />}
          {step === 'how' && <HowStep key="how" next={next} />}
          {step === 'who' && (
            <WhoStep
              key="who"
              mode={mode}
              onMode={setMode}
              token={token}
              exposed={instance.needsSetupToken}
              openAllowed={instance.openAllowed}
              // The way back is closed now: the steps before it leave the history too.
              done={(nowTeam) => goTo(nowTeam ? 'mail' : 'models', null, true)}
              refused={() => navigate('/setup?step=who&refused=1', { replace: true })}
            />
          )}
          {step === 'mail' && <MailStep key="mail" next={next} join={instance.signIn.join} />}
          {step === 'models' && <ModelsStep key="models" next={next} {...detection} />}
          {step === 'first' && <FirstStep key="first" />}
        </AnimatePresence>
      </Nav>
    </main>
  );
}

/** Reads what the server kept to come back at the right step. */
function Resume({ team }: { team: boolean }) {
  const agents = useAgents();
  const mail = useMail();
  const all = [agents, mail];
  const failed = all.some((q) => q.isError && q.data === undefined);
  const step =
    agents.data && mail.data !== undefined
      ? resumeAt({ team, mail: !!mail.data, agents: agents.data.length > 0 })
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

/**
 * Asks every provider for its state once, as soon as there is an owner, and follows the answers: most have come in when
 * their step opens.
 */
function useDetection(enabled: boolean): Detection {
  const qc = useQueryClient();
  const sweep = useQuery({
    queryKey: ['setup', 'detection'],
    queryFn: async () => {
      await api('/providers/refresh', { body: {} });
      await qc.invalidateQueries({ queryKey: keys.providers });
      return true;
    },
    enabled,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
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

function LanguageStep({ next }: { next: () => void }) {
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
    <StepPage mark form title={t('title')} lead={t('lead')} next={{ run: next }}>
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="mb-2 text-[13px] font-[550]">{t('legend')}</legend>
        {(Object.keys(LOCALES) as Locale[]).map((l) => (
          <label
            key={l}
            lang={l}
            className="flex h-12 items-center gap-3 rounded-md px-3.5 text-[15px] shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover has-checked:bg-blue-wash has-checked:shadow-[inset_0_0_0_1px_var(--color-blue)] has-focus-visible:shadow-[inset_0_0_0_1px_var(--color-blue),0_0_0_3px_#d3e6f9]"
          >
            <input
              type="radio"
              name="locale"
              checked={picked === l}
              autoFocus={l === locale}
              onChange={() => pick(l)}
              className="size-4 shrink-0 accent-blue outline-none"
            />
            <Flag locale={l} size={22} />
            {LOCALES[l]}
          </label>
        ))}
      </fieldset>
    </StepPage>
  );
}
