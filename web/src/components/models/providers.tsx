'use client';

import {
  ArrowClockwiseIcon,
  CaretDownIcon,
  CheckIcon,
  CopyIcon,
  DotsThreeIcon,
  PencilSimpleIcon,
  PlusIcon,
  SwapIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useFormatter } from 'use-intl';
import { Choice, LoadError, PageHead, PasswordInput, ReadOnlyNote } from '@/components/settings/parts';
import { Button, Field, IconButton, Input } from '@/components/ui/controls';
import { Skeleton, VendorMark } from '@/components/ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator, Popover } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useCopy } from '@/components/ui/use-copy';
import {
  ApiError,
  api,
  keys,
  useAgents,
  useDeleteProvider,
  useMe,
  useProviders,
  useRefreshProvider,
  useRefreshProviders,
} from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useDates, useT } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import { navigate } from '@/lib/router';
import type { Access, Agent, Limit, NewProvider, Provider, ProviderState, Vendor } from '@/lib/types';
import { refocus, useRowFocus } from './focus';
import { Labelled, LINK, ModelText, Select } from './select';
import { alive, byState, findModels, standing, wayIn, windowOf } from './util';

/** Where each vendor hands out keys. `custom` has no such place. */
const KEY_PAGE: Partial<Record<Vendor, string>> = {
  anthropic: 'https://platform.claude.com/settings/keys',
  openai: 'https://platform.openai.com/settings/organization/api-keys',
  google: 'https://aistudio.google.com/apikeys',
  meta: 'https://dev.meta.ai',
  xai: 'https://console.x.ai/team/default/api-keys',
  mistral: 'https://console.mistral.ai/api-keys',
  openrouter: 'https://openrouter.ai/settings/keys',
};
const VENDORS: Vendor[] = ['anthropic', 'openai', 'google', 'meta', 'xai', 'mistral', 'openrouter', 'custom'];

const DOT: Record<ProviderState, string> = {
  ok: 'bg-green',
  limited: 'bg-[#d9822b]',
  signed_out: 'bg-red',
  unreachable: 'bg-red',
  missing: 'bg-line-strong',
  unchecked: 'bg-line-strong',
};

/** The present, kept up to date: "3 min ago" and "back at 14:52" must not go stale on an open page. */
function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** Up or down, in a few words. `brief` leaves the number of models out. */
function useStanding() {
  const t = useT('models.state');
  const dates = useDates();
  const now = useNow();
  return (provider: Provider, brief?: boolean) => {
    const s = standing(provider, now);
    return 'count' in s
      ? brief
        ? t('readyBare')
        : t('ready', { count: s.count })
      : 'at' in s
        ? t(s.key, { date: dates.date(s.at), time: dates.time(s.at) })
        : t(s.key);
  };
}

/** What tells two providers of one vendor apart: an address, the end of a key. */
export function useOrigin() {
  const t = useT('models.providers');
  return (p: Provider): string[] =>
    p.access === 'subscription'
      ? []
      : [p.baseUrl, p.keyHint ? t('keyHint', { hint: p.keyHint }) : p.vendor === 'custom' ? t('noKey') : null].filter(
          (x) => x !== null,
        );
}

export function StateLine({
  provider,
  brief,
  children,
}: {
  provider: Provider;
  brief?: boolean;
  children?: (words: string) => ReactNode;
}) {
  const words = useStanding()(provider, brief);
  return (
    <span className="flex min-w-0 items-baseline gap-1.5 text-[13px] text-soft">
      <span
        aria-hidden
        className={cn('size-2 shrink-0 rounded-full transition-colors duration-200', DOT[provider.state])}
      />
      <span className="min-w-0">{children ? children(words) : words}</span>
    </span>
  );
}

/**
 * Command line tools and API keys: what each one offers, and whether it answers. `compact`: in the setup, one way at a
 * time.
 */
export function ProvidersPanel({ compact }: { compact?: boolean }) {
  const t = useT('models');
  const me = useMe();
  const providers = useProviders();
  const agents = useAgents();
  const refresh = useRefreshProviders();
  const dates = useDates();
  const now = useNow();
  const group = useId();
  const [adding, setAdding] = useState(false);
  const [picked, setPicked] = useState<Access | null>(null);
  const admin = me.data?.role === 'admin';
  const all = providers.data ?? [];
  const ready = providers.data && me.data;
  const error = providers.error ?? me.error;
  const tools = byState(all.filter((p) => p.access === 'subscription'));
  const present = tools.filter((p) => p.state !== 'missing');
  const missing = tools.filter((p) => p.state === 'missing');
  const apiKeys = all.filter((p) => p.access === 'api_key');
  const checked = Math.min(...all.flatMap((p) => p.checkedAt ?? []));
  const keyRows = useRowFocus(apiKeys.map((p) => p.id));

  const refreshing = admin && (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {Number.isFinite(checked) && (
        <span className="text-[13px] text-soft">
          {t('providers.lastCheck', { when: dates.ago(checked, Math.max(now, checked)) })}
        </span>
      )}
      <Button size="sm" loading={refresh.isPending} disabled={!ready} onClick={() => refresh.mutate()}>
        <ArrowClockwiseIcon size={14} weight="bold" className="text-soft" />
        {t('providers.refresh')}
      </Button>
    </div>
  );
  const add = admin && (
    <Button data-add size="sm" onClick={() => setAdding(true)}>
      <PlusIcon size={14} weight="bold" className="text-soft" />
      {t('providers.add')}
    </Button>
  );

  const toolList = !ready ? (
    <RowsSkeleton count={3} limits={!compact} />
  ) : tools.length ? (
    <>
      {present.map((p) => (
        <ToolRow key={p.id} tool={p} compact={compact} />
      ))}
      {missing.length > 0 && (
        <MissingTools
          key={compact && !present.length ? 'only' : 'rest'}
          tools={missing}
          opened={compact && !present.length}
        />
      )}
    </>
  ) : (
    <Nothing>{t('providers.noTools')}</Nothing>
  );
  const keyList = !ready ? (
    <RowsSkeleton count={1} />
  ) : apiKeys.length ? (
    apiKeys.map((p) => <KeyRow key={p.id} provider={p} admin={admin} agents={agents.data ?? []} compact={compact} />)
  ) : (
    <Nothing>{t('providers.noKeys')}</Nothing>
  );

  if (!ready && error)
    return (
      <>
        {!compact && <PageHead title={t('providers.title')}>{t('providers.intro')}</PageHead>}
        <LoadError
          error={error}
          retry={() => void Promise.all([providers.refetch(), me.refetch()])}
          busy={providers.isFetching || me.isFetching}
        />
      </>
    );

  if (compact) {
    const way = picked ?? (ready ? wayIn(all) : 'subscription');
    const working = tools.filter((p) => p.state === 'ok').length;
    // Each way says what it already gives: going to the other one loses nothing.
    const choice = (access: Access, label: string, hint: string, done: string | false) => (
      <Choice
        name={group}
        checked={way === access}
        onChange={() => setPicked(access)}
        label={label}
        hint={
          <>
            {hint}
            {done && <span className="block text-green">{done}</span>}
          </>
        }
      />
    );
    return (
      <>
        <div role="radiogroup" aria-label={t('providers.title')} className="space-y-1">
          {choice(
            'subscription',
            t('providers.useSubscriptions'),
            t('providers.useSubscriptionsHint'),
            working > 0 && t('providers.toolsReady', { count: working }),
          )}
          {choice(
            'api_key',
            t('providers.useKeys'),
            t('providers.useKeysHint'),
            apiKeys.length > 0 && t('providers.keysAdded', { count: apiKeys.length }),
          )}
        </div>
        <div ref={keyRows} key={way} className="mt-5 animate-fade">
          {way === 'subscription' ? (
            <>
              <div className="flex justify-end border-b border-line pb-3">{refreshing}</div>
              <ul>{toolList}</ul>
            </>
          ) : apiKeys.length ? (
            <>
              <ul className="border-t border-line">{keyList}</ul>
              <div className="mt-3">{add}</div>
            </>
          ) : (
            <div className="border-t border-line pt-5">
              <KeyForm inline mode="add" onClose={() => refocus(keyRows, 'add')} compact />
            </div>
          )}
        </div>
        <KeyDialog mode={adding ? 'add' : null} onClose={() => setAdding(false)} compact />
      </>
    );
  }

  const sections = [
    <ProvidersSection
      key="tools"
      title={t('providers.subscription')}
      intro={t('providers.subscriptionIntro')}
      action={refreshing}
    >
      {toolList}
    </ProvidersSection>,
    <div key="keys" ref={keyRows}>
      <ProvidersSection title={t('providers.api')} intro={t('providers.apiIntro')} action={add}>
        {keyList}
      </ProvidersSection>
    </div>,
  ];
  return (
    <>
      <PageHead title={t('providers.title')}>{t('providers.intro')}</PageHead>
      {me.data && !admin && <ReadOnlyNote />}
      {/* Without any tool on the host, a key is the shortest way. */}
      <div className="space-y-8">{ready && !present.length ? sections.reverse() : sections}</div>
      <KeyDialog mode={adding ? 'add' : null} onClose={() => setAdding(false)} />
    </>
  );
}

const ProvidersSection = ({
  title,
  intro,
  action,
  children,
}: {
  title: string;
  intro: string;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <section>
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-line pb-3">
      <div className="min-w-0 flex-1 basis-72">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="mt-0.5 max-w-[62ch] text-[13px] text-soft">{intro}</p>
      </div>
      {action}
    </div>
    <ul>{children}</ul>
  </section>
);

const Nothing = ({ children }: { children: ReactNode }) => <li className="py-4 text-sm text-soft">{children}</li>;

const RowsSkeleton = ({ count, limits }: { count: number; limits?: boolean }) =>
  Array.from({ length: count }, (_, i) => (
    <li key={i} aria-busy className="flex gap-3 border-b border-line py-3.5 last:border-b-0">
      <Skeleton className="size-8 shrink-0" />
      <div className="flex-1 space-y-1.5 py-[1.5px]">
        <Skeleton className="w-28" />
        <Skeleton className="h-3.5 w-44 max-w-full" />
        {limits && <Skeleton className="mt-3 h-6 w-full max-w-[528px]" />}
      </div>
    </li>
  ));

/** One provider: who, in which state, and what to do about it. */
const ProviderLine = ({
  provider,
  about,
  action,
  children,
}: {
  provider: Provider;
  about?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) => (
  // `tabIndex`: takes the focus when the button that opened a dialog is gone.
  <li tabIndex={-1} className="flex gap-3 border-b border-line py-3.5 outline-none last:border-b-0">
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md shadow-[inset_0_0_0_1px_var(--color-line-strong)]">
      <VendorMark vendor={provider.vendor} size={20} />
    </span>
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="min-w-0 font-[550] wrap-anywhere">{provider.label}</span>
        {about && <span className="min-w-0 text-[13px] text-soft wrap-anywhere">{about}</span>}
      </p>
      <StateLine provider={provider}>
        {(words) => (provider.models.length ? <ModelsPopover provider={provider}>{words}</ModelsPopover> : words)}
      </StateLine>
      {children}
    </div>
    {action}
  </li>
);

/** The state opens the list it comes from: what the provider answered, not what we suppose. */
function ModelsPopover({ provider, children }: { provider: Provider; children: string }) {
  const t = useT('models.providers');
  const models = findModels(provider.models, '');
  return (
    <Popover
      className="w-[min(420px,calc(100vw-20px))]"
      trigger={
        <button
          type="button"
          aria-label={`${children}. ${t('showModels', { provider: provider.label })}`}
          className="-mx-1 rounded px-1 text-left transition-colors duration-100 hover:bg-hover hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink"
        >
          {children}
          <CaretDownIcon size={12} weight="bold" className="ml-1 inline text-icon" />
        </button>
      }
    >
      <ul
        // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and the arrows need the focus for that.
        tabIndex={0}
        aria-label={t('showModels', { provider: provider.label })}
        className="max-h-[min(360px,calc(var(--radix-popover-content-available-height)-8px))] overflow-y-auto overscroll-contain rounded-md"
      >
        {models.map((m, i) => (
          <li key={m.id}>
            {m.legacy && !models[i - 1]?.legacy && (
              <p className="px-2 pt-2 pb-1 text-xs font-[550] text-faint">{t('older')}</p>
            )}
            <div className="flex px-2 py-1">
              <ModelText name={m.name} code={m.id === m.name ? undefined : m.id} text={m.description} />
            </div>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

function ToolRow({ tool, compact }: { tool: Provider; compact?: boolean }) {
  const t = useT('models.providers');
  const command = tool.state === 'signed_out' ? tool.loginCommand : null;
  const why = tool.state === 'unreachable' || (tool.state === 'signed_out' && !command) ? tool.detail : null;
  return (
    <ProviderLine provider={tool} about={tool.plan && t('plan', { plan: tool.plan })}>
      {why && <Why>{noteText(why)}</Why>}
      {command && (
        <>
          <Why>{t('signInWith')}</Why>
          <Command text={command} />
        </>
      )}
      {/* The setup only shows a quota about to run out. */}
      {(tool.state === 'ok' || tool.state === 'limited') && (
        <Limits limits={compact ? tool.limits.filter((l) => l.usedPercent >= FULL) : tool.limits} />
      )}
    </ProviderLine>
  );
}

/** The tools nobody installed, in one line that opens on how to install them. */
function MissingTools({ tools, opened = false }: { tools: Provider[]; opened?: boolean }) {
  const t = useT('models.providers');
  const [open, setOpen] = useState(opened);
  const panel = useId();
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="-mx-2 my-1 flex min-h-10 w-[calc(100%+16px)] items-center gap-3 rounded-md px-2 text-left text-sm text-soft transition-colors duration-100 hover:bg-hover hover:text-ink"
      >
        <span className="flex shrink-0 gap-1.5">
          {tools.map((p) => (
            <VendorMark key={p.id} vendor={p.vendor} size={16} />
          ))}
        </span>
        <span className="min-w-0 flex-1">{t('missingCount', { count: tools.length })}</span>
        <CaretDownIcon
          size={12}
          weight="bold"
          className={cn('shrink-0 text-faint transition-transform duration-200 ease-out', open && 'rotate-180')}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panel}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE }}
            className="overflow-hidden"
          >
            <Why>{t('installWith')}</Why>
            <ul className="mt-2 space-y-2 pb-2">
              {tools.map((p) => (
                <li key={p.id} className="@2xl:flex @2xl:items-center @2xl:gap-3">
                  <span className="flex w-28 shrink-0 items-center gap-2 text-sm">
                    <VendorMark vendor={p.vendor} size={16} />
                    {p.label}
                  </span>
                  {p.installCommand && <Command text={p.installCommand} />}
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

const Why = ({ children }: { children: ReactNode }) => (
  <p className="mt-1 max-w-[62ch] text-[13px] text-soft">{children}</p>
);

/** Percent of a quota from which it is about to run out. */
const FULL = 90;

/** Thin bars: how much of each window of the plan is used. */
function Limits({ limits }: { limits: Limit[] }) {
  const t = useT('models.limit');
  const dates = useDates();
  const now = useNow();
  if (!limits.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-end gap-x-8 gap-y-2.5">
      {limits.map((l, i) => {
        const { unit, count } = windowOf(l.windowMinutes);
        const used = Math.min(1, Math.max(0, l.usedPercent / 100));
        const label = t(unit, { used, count });
        const today = l.resetsAt !== null && new Date(l.resetsAt).toDateString() === new Date(now).toDateString();
        return (
          <div key={i} className="w-full max-w-[15.5rem]">
            <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-soft tabular-nums">
              <span>{label}</span>
              {l.resetsAt !== null && l.resetsAt > now && (
                <span className="text-faint">
                  {today
                    ? t('resetsToday', { time: dates.time(l.resetsAt) })
                    : t('resetsOn', { date: dates.date(l.resetsAt) })}
                </span>
              )}
            </p>
            <div
              role="meter"
              aria-label={label}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(used * 100)}
              className="mt-1 h-1 overflow-hidden rounded-full bg-active"
            >
              <div
                style={{ width: `${used * 100}%` }}
                className={cn(
                  'h-full rounded-full transition-[width,background-color] duration-[280ms] ease-out',
                  used * 100 >= FULL ? DOT.limited : 'bg-blue',
                )}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * A command to paste in a terminal. The text shown is the one selected when the browser refuses to copy (plain http).
 */
function Command({ text }: { text: string }) {
  const t = useT('models.providers');
  const c = useT('common');
  const code = useRef<HTMLElement>(null);
  const { copied, copy } = useCopy(code);
  return (
    <div className="mt-1.5 flex w-fit max-w-full items-start gap-1 rounded-md bg-wash py-1 pr-1 pl-2.5">
      <code ref={code} className="min-w-0 py-0.5 font-mono text-[13px] leading-5 wrap-anywhere select-all">
        {text}
      </code>
      <IconButton label={copied ? c('copied') : t('copyCommand')} size={24} onClick={() => void copy()}>
        {copied ? <CheckIcon size={14} weight="bold" className="text-green" /> : <CopyIcon size={14} weight="fill" />}
      </IconButton>
    </div>
  );
}

type Mode = 'add' | 'key' | 'name';

function KeyRow({
  provider,
  admin,
  agents,
  compact,
}: {
  provider: Provider;
  admin: boolean;
  agents: Agent[];
  compact?: boolean;
}) {
  const t = useT('models.providers');
  const k = useT('models.key');
  const f = useFormatter();
  const again = useRefreshProvider();
  const remove = useDeleteProvider();
  const [mode, setMode] = useState<Mode | null>(null);
  const [removing, setRemoving] = useState(false);
  const users = alive(agents).filter((a) => a.providerId === provider.id);
  const about = useOrigin()(provider);
  const standingOf = useStanding();
  const row = useRef<HTMLDivElement>(null);
  const check = () => {
    if (again.isPending) return;
    again.mutate(provider.id, {
      onSuccess: (p) =>
        (p.state === 'ok' ? toast.ok : toast.error)(t('checked', { provider: p.label, state: standingOf(p) })),
      // The button that asked leaves the row once the provider answers.
      onSettled: () => refocus(row, 'menu'),
    });
  };
  const change = t(provider.vendor === 'custom' ? 'address' : 'replace');
  const broken = provider.state === 'unreachable' || provider.state === 'unchecked';

  return (
    <ProviderLine
      provider={provider}
      about={about.map((x) => (
        <span key={x} className="mr-3 inline-block last:mr-0">
          {x}
        </span>
      ))}
      action={
        admin && (
          <div ref={row}>
            <Menu
              align="end"
              trigger={
                <IconButton
                  data-menu
                  label={t('menu', { provider: provider.label })}
                  aria-busy={again.isPending || undefined}
                >
                  {again.isPending ? (
                    <ArrowClockwiseIcon size={16} weight="bold" className="animate-spin" />
                  ) : (
                    <DotsThreeIcon size={18} weight="bold" />
                  )}
                </IconButton>
              }
            >
              <MenuItem icon={<ArrowClockwiseIcon size={14} weight="bold" />} onSelect={check}>
                {t('check')}
              </MenuItem>
              <MenuItem icon={<SwapIcon size={14} weight="bold" />} onSelect={() => setMode('key')}>
                {change}
              </MenuItem>
              <MenuItem icon={<PencilSimpleIcon size={14} weight="fill" />} onSelect={() => setMode('name')}>
                {t('rename')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<TrashIcon size={14} weight="fill" />} onSelect={() => setRemoving(true)}>
                {t('remove')}
              </MenuItem>
            </Menu>
          </div>
        )
      }
    >
      {provider.state === 'signed_out' ? (
        <Why>{provider.keyHint ? t('refused') : k('needed')}</Why>
      ) : (
        provider.state === 'unreachable' && provider.detail && <Why>{noteText(provider.detail)}</Why>
      )}
      {admin && provider.state === 'signed_out' && (
        <Button size="sm" className="mt-2" onClick={() => setMode('key')}>
          {change}
        </Button>
      )}
      {admin && broken && (
        <Button size="sm" className="mt-2" loading={again.isPending} onClick={check}>
          {t('check')}
        </Button>
      )}
      <KeyDialog mode={mode} provider={provider} onClose={() => setMode(null)} compact={compact} />
      {/* The server refuses to remove a provider in use: say it before the person confirms, with the way out. */}
      <Dialog
        open={removing && users.length > 0}
        onOpenChange={setRemoving}
        title={t('inUseTitle', { provider: provider.label })}
        description={t('inUseText', { agents: f.list(users.map((a) => a.name)), count: users.length })}
        className="max-w-[420px]"
        footer={
          !compact && (
            <Button variant="primary" onClick={() => navigate('/settings/agents')}>
              {t('seeAgents')}
            </Button>
          )
        }
      />
      <ConfirmDialog
        open={removing && !users.length}
        onOpenChange={setRemoving}
        title={t('removeTitle', { provider: provider.label })}
        description={t(provider.keyHint ? 'removeText' : 'removeAddress')}
        action={t('remove')}
        loading={remove.isPending}
        onConfirm={() =>
          remove.mutate(provider.id, {
            onSuccess: () => toast.ok(t('removed', { provider: provider.label })),
            onSettled: () => setRemoving(false),
          })
        }
      />
    </ProviderLine>
  );
}

/**
 * Adds a key, or changes the key, address or name of one. Closed when `mode` is `null`; the last form stays drawn while
 * the dialog fades.
 */
function KeyDialog({
  mode,
  provider,
  onClose,
  compact,
}: {
  mode: Mode | null;
  provider?: Provider;
  onClose: () => void;
  compact?: boolean;
}) {
  const [last, setLast] = useState<{ mode: Mode; run: number }>({ mode: 'add', run: 0 });
  const [open, setOpen] = useState(false);
  if (open !== !!mode) {
    setOpen(!!mode);
    if (mode) setLast({ mode, run: last.run + 1 });
  }
  return (
    <KeyForm key={last.run} open={open} mode={last.mode} provider={provider} onClose={onClose} compact={compact} />
  );
}

/** In a dialog, or `inline`: drawn in the page with its own button. */
function KeyForm({
  open = false,
  inline,
  mode,
  provider,
  onClose,
  compact,
}: {
  open?: boolean;
  inline?: boolean;
  mode: Mode;
  provider?: Provider;
  onClose: () => void;
  compact?: boolean;
}) {
  const t = useT('models.key');
  const c = useT('common');
  const qc = useQueryClient();
  const [vendor, setVendor] = useState<Vendor>(provider?.vendor ?? 'anthropic');
  const [key, setKey] = useState('');
  const [address, setAddress] = useState(provider?.baseUrl ?? '');
  const [name, setName] = useState(mode === 'name' ? (provider?.label ?? '') : '');
  const [error, setError] = useState<{ on: 'key' | 'address' | 'name'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const custom = vendor === 'custom';
  const form = useId();
  const fields = useRef<HTMLFormElement>(null);
  const asking = useRef<AbortController>(null);
  const page = KEY_PAGE[vendor];
  const errorOn = (field: 'key' | 'address' | 'name') => (error?.on === field ? error.text : null);

  useEffect(() => {
    if (error) fields.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus();
  }, [error]);

  // A server can take 20 seconds not to answer. The check stops with the dialog, and nothing is saved.
  const close = () => {
    asking.current?.abort();
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // React passes the submit of a dialog on to the form it was opened from.
    e.stopPropagation();
    if (busy) return;
    const baseUrl = address.trim();
    if (mode === 'name' && !name.trim()) return setError({ on: 'name', text: t('nameRequired') });
    if (mode !== 'name' && custom && !/^https?:\/\/\S+$/i.test(baseUrl))
      return setError({ on: 'address', text: t('addressRequired') });
    if (mode !== 'name' && !custom && !key.trim()) return setError({ on: 'key', text: t('keyRequired') });
    setError(null);
    setBusy(true);
    const { signal } = (asking.current = new AbortController());
    try {
      let saved: Provider;
      if (mode === 'add') {
        const body: NewProvider = {
          vendor,
          label: (custom && name.trim()) || null,
          key: key.trim() || null,
          baseUrl: custom ? baseUrl : null,
        };
        saved = await api<Provider>('/providers', { body, signal });
        if (saved.state === 'limited') toast.error(t('addedLimited', { provider: saved.label }));
        else
          toast.ok(
            t('added', { provider: saved.label, count: saved.models.length }),
            compact ? undefined : { label: t('addAgent'), onClick: () => navigate('/settings/agents') },
          );
      } else {
        const body =
          mode === 'name'
            ? { label: name.trim() }
            : { ...(key.trim() && { key: key.trim() }), ...(custom && { baseUrl }) };
        saved = await api<Provider>(`/providers/${provider!.id}`, { method: 'PATCH', body, signal });
        toast.ok(mode === 'key' && !custom ? t('replaced') : t('saved', { provider: saved.label }));
      }
      qc.setQueryData<Provider[]>(
        keys.providers,
        (l) => l && (l.some((p) => p.id === saved.id) ? l.map((p) => (p.id === saved.id ? saved : p)) : [...l, saved]),
      );
      void qc.invalidateQueries({ queryKey: keys.agents });
      onClose();
    } catch (e) {
      if (signal.aborted) return;
      // Said here and not in a toast: it is about what was just typed.
      const refused = e instanceof ApiError && e.note.code === 'agent_signed_out';
      setError({
        on: mode === 'name' ? 'name' : custom && !refused ? 'address' : 'key',
        text: refused ? t(key.trim() || provider?.keyHint ? 'refused' : 'needed') : (e as Error).message,
      });
    }
    setBusy(false);
  };

  const pickVendor = (v: Vendor) => {
    if (v === vendor) return;
    setVendor(v);
    // A key pasted for one vendor must never be sent to another.
    setKey('');
    setError(null);
  };
  const label = provider?.label ?? '';
  const button = (
    <Button type="submit" form={form} variant={inline ? 'secondary' : 'primary'} loading={busy}>
      {mode === 'add' ? t('add') : mode === 'name' ? t('rename') : custom ? c('save') : t('replace')}
    </Button>
  );
  const content = (
    <form ref={fields} id={form} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
      {mode === 'add' && (
        <Labelled form label={t('vendor')} hint={custom && t('customHint')}>
          <Menu
            className="w-(--radix-dropdown-menu-trigger-width)"
            trigger={
              <Select
                label={t('vendor')}
                value={c(`vendor.${vendor}`)}
                icon={<VendorMark vendor={vendor} size={16} />}
              />
            }
          >
            {VENDORS.map((v) => (
              <MenuItem
                key={v}
                icon={<VendorMark vendor={v} size={16} />}
                checked={v === vendor}
                onSelect={() => pickVendor(v)}
              >
                {c(`vendor.${v}`)}
              </MenuItem>
            ))}
          </Menu>
        </Labelled>
      )}
      {mode !== 'name' && custom && (
        <Field label={t('address')} hint={t('addressHint')} error={errorOn('address')}>
          <Input
            autoFocus={mode === 'key'}
            type="url"
            inputMode="url"
            value={address}
            onChange={(e) => (setAddress(e.target.value), setError(null))}
            placeholder="http://localhost:11434/v1"
            aria-invalid={!!errorOn('address') || undefined}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
          />
        </Field>
      )}
      {mode !== 'name' && (
        <Field
          label={t('key')}
          error={errorOn('key')}
          hint={
            custom
              ? t(provider?.keyHint ? 'keyKept' : 'keyOptional')
              : page &&
                t.rich('keyWhere', {
                  site: new URL(page).host,
                  link: (text) => (
                    <a href={page} target="_blank" rel="noreferrer" className={LINK}>
                      {text}
                    </a>
                  ),
                })
          }
        >
          <PasswordInput
            autoFocus={!custom && !inline}
            value={key}
            onChange={(e) => (setKey(e.target.value), setError(null))}
            aria-invalid={!!errorOn('key') || undefined}
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
          />
        </Field>
      )}
      {(mode === 'name' || (mode === 'add' && custom)) && (
        <Field label={t('name')} hint={mode === 'add' && t('nameHint')} error={errorOn('name')}>
          <Input
            autoFocus={mode === 'name'}
            value={name}
            onChange={(e) => (setName(e.target.value), setError(null))}
            placeholder={mode === 'add' ? t('namePlaceholder') : undefined}
            maxLength={60}
            aria-invalid={!!errorOn('name') || undefined}
            autoComplete="off"
          />
        </Field>
      )}
      {mode !== 'name' && <p className="text-[13px] text-soft">{t(custom ? 'safeAddress' : 'safe')}</p>}
      {inline && button}
    </form>
  );
  if (inline) return content;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={
        mode === 'add'
          ? t('addTitle')
          : mode === 'name'
            ? t('renameTitle', { provider: label })
            : t(custom ? 'addressTitle' : 'replaceTitle', { provider: label })
      }
      className="max-w-[440px]"
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {c('cancel')}
          </Button>
          {button}
        </>
      }
    >
      {content}
    </Dialog>
  );
}
