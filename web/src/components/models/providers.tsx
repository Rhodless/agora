'use client';

import { ArrowClockwiseIcon, CaretDownIcon, CheckIcon, CopyIcon, DotsThreeIcon, PencilSimpleIcon, PlusIcon, SwapIcon, TrashIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useFormatter } from 'use-intl';
import { LoadError, PageHead, PasswordInput, ReadOnlyNote } from '@/components/settings/parts';
import { Button, Field, IconButton, Input } from '@/components/ui/controls';
import { Skeleton, VendorMark } from '@/components/ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator, Popover } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { api, ApiError, keys, useAgents, useDeleteProvider, useMe, useProviders, useRefreshProvider, useRefreshProviders } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useDates, useT } from '@/lib/i18n';
import { navigate } from '@/lib/router';
import type { Agent, Limit, NewProvider, Provider, ProviderState, Vendor } from '@/lib/types';
import { Labelled, ModelText, Select } from './select';
import { alive, findModels, standing, windowOf } from './util';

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
  ok: 'bg-green', limited: 'bg-[#d9822b]', signed_out: 'bg-red', unreachable: 'bg-red', missing: 'bg-line-strong', unchecked: 'bg-line-strong',
};

/** The present, kept up to date: "3 min ago" and "back at 14:52" must not go stale on an open page. */
export function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** Up or down, in a sentence. `brief` leaves the number of models out. */
export function StateLine({ provider, brief, children }: { provider: Provider; brief?: boolean; children?: (words: string) => ReactNode }) {
  const t = useT('models.state');
  const now = useNow();
  const s = standing(provider, now);
  const words = 'count' in s ? (brief ? t('readyBare') : t('ready', { count: s.count })) : 'at' in s ? t(s.key, { at: s.at }) : t(s.key);
  return (
    <span className="flex min-w-0 items-baseline gap-1.5 text-[13px] text-soft">
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full transition-colors duration-200', DOT[provider.state])} />
      <span className="min-w-0">{children ? children(words) : words}</span>
    </span>
  );
}

/** Command line tools and API keys: what each one offers, and whether it answers. */
export function ProvidersPanel({ compact }: { compact?: boolean }) {
  const t = useT('models');
  const me = useMe();
  const providers = useProviders();
  const agents = useAgents();
  const refresh = useRefreshProviders();
  const dates = useDates();
  const now = useNow();
  const [adding, setAdding] = useState(false);
  const admin = me.data?.role === 'admin';
  const ready = providers.data && me.data;
  const error = providers.error ?? me.error;
  const tools = (providers.data ?? []).filter((p) => p.access === 'subscription').sort((a, b) => Number(a.state === 'missing') - Number(b.state === 'missing'));
  const apiKeys = (providers.data ?? []).filter((p) => p.access === 'api_key');
  const checked = Math.min(...(providers.data ?? []).flatMap((p) => p.checkedAt ?? []));

  return (
    <>
      {!compact && <PageHead title={t('providers.title')}>{t('providers.intro')}</PageHead>}
      {me.data && !admin && <ReadOnlyNote />}
      {!ready && error ? (
        <LoadError error={error} retry={() => void Promise.all([providers.refetch(), me.refetch()])} busy={providers.isFetching || me.isFetching} />
      ) : (
        <>
          <Section
            compact={compact}
            title={t('providers.subscription')}
            intro={t('providers.subscriptionIntro')}
            action={
              admin && (
                <div className="flex items-center gap-3">
                  {Number.isFinite(checked) && <span className="text-[13px] text-soft">{t('providers.lastCheck', { when: dates.ago(checked, Math.max(now, checked)) })}</span>}
                  <Button size="sm" loading={refresh.isPending} disabled={!ready} onClick={() => refresh.mutate()}>
                    <ArrowClockwiseIcon size={14} weight="bold" className="text-soft" />
                    {t('providers.refresh')}
                  </Button>
                </div>
              )
            }
          >
            {!ready ? <RowsSkeleton count={3} limits /> : tools.length ? tools.map((p) => <ToolRow key={p.id} tool={p} />) : <Nothing>{t('providers.noTools')}</Nothing>}
          </Section>
          <Section
            compact={compact}
            title={t('providers.api')}
            intro={t('providers.apiIntro')}
            action={admin && <Button size="sm" onClick={() => setAdding(true)}><PlusIcon size={14} weight="bold" className="text-soft" />{t('providers.add')}</Button>}
          >
            {!ready ? <RowsSkeleton count={1} /> : apiKeys.length ? apiKeys.map((p) => <KeyRow key={p.id} provider={p} admin={admin} agents={agents.data ?? []} compact={compact} />) : <Nothing>{t('providers.noKeys')}</Nothing>}
          </Section>
        </>
      )}
      <KeyDialog mode={adding ? 'add' : null} onClose={() => setAdding(false)} compact={compact} />
    </>
  );
}

const Section = ({ title, intro, action, compact, children }: { title: string; intro: string; action?: ReactNode; compact?: boolean; children: ReactNode }) => (
  <section className="mt-8 first-of-type:mt-0">
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-line pb-3">
      {/* The column of the setup is too narrow for both: the text keeps the whole line. */}
      <div className={cn('min-w-0 flex-1', compact ? 'basis-full' : 'basis-72')}>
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
const ProviderLine = ({ provider, about, action, children }: { provider: Provider; about?: ReactNode; action?: ReactNode; children?: ReactNode }) => (
  <li className="flex gap-3 border-b border-line py-3.5 last:border-b-0">
    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-md shadow-[inset_0_0_0_1px_var(--color-line-strong)]">
      <VendorMark vendor={provider.vendor} size={20} />
    </span>
    <div className="min-w-0 flex-1">
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="min-w-0 font-[550] wrap-anywhere">{provider.label}</span>
        {about && <span className="min-w-0 text-[13px] text-soft wrap-anywhere">{about}</span>}
      </p>
      <StateLine provider={provider}>{(words) => (provider.models.length ? <Models provider={provider}>{words}</Models> : words)}</StateLine>
      {children}
    </div>
    {action}
  </li>
);

/** The state opens the list it comes from: what the provider answered, not what we suppose. */
function Models({ provider, children }: { provider: Provider; children: string }) {
  const t = useT('models.providers');
  const models = findModels(provider.models, '');
  return (
    <Popover
      className="w-[min(420px,calc(100vw-20px))]"
      trigger={
        <button type="button" aria-label={`${children}. ${t('showModels', { provider: provider.label })}`} className="-mx-1 rounded px-1 text-left transition-colors duration-100 hover:bg-hover hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink">
          {children}
          <CaretDownIcon size={12} weight="bold" className="ml-1 inline text-faint" />
        </button>
      }
    >
      <ul tabIndex={0} aria-label={t('showModels', { provider: provider.label })} className="max-h-[min(360px,calc(var(--radix-popover-content-available-height)-8px))] overflow-y-auto overscroll-contain rounded-md">
        {models.map((m, i) => (
          <li key={m.id}>
            {m.legacy && !models[i - 1]?.legacy && <p className="px-2 pt-2 pb-1 text-xs font-[550] text-faint">{t('older')}</p>}
            <div className="flex px-2 py-1"><ModelText name={m.name} code={m.id === m.name ? undefined : m.id} text={m.description} /></div>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

function ToolRow({ tool }: { tool: Provider }) {
  const t = useT('models.providers');
  const command = tool.state === 'missing' ? tool.installCommand : tool.state === 'signed_out' ? tool.loginCommand : null;
  const why = tool.state === 'unreachable' || (tool.state === 'signed_out' && !command) ? tool.detail : null;
  return (
    <ProviderLine provider={tool} about={tool.plan && t('plan', { plan: tool.plan })}>
      {why && <Why>{noteText(why)}</Why>}
      {command && (
        <>
          <Why>{t(tool.state === 'missing' ? 'installWith' : 'signInWith')}</Why>
          <Command text={command} />
        </>
      )}
      {(tool.state === 'ok' || tool.state === 'limited') && <Limits limits={tool.limits} />}
    </ProviderLine>
  );
}

const Why = ({ children }: { children: ReactNode }) => <p className="mt-1 max-w-[62ch] text-[13px] text-soft">{children}</p>;

/** Thin bars: how much of each window of the plan is used. */
function Limits({ limits }: { limits: Limit[] }) {
  const t = useT('models.limit');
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
              {l.resetsAt !== null && l.resetsAt > now && <span className="text-faint">{t(today ? 'resetsToday' : 'resetsOn', { at: l.resetsAt })}</span>}
            </p>
            <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used * 100)} className="mt-1 h-1 overflow-hidden rounded-full bg-active">
              <div style={{ width: `${used * 100}%` }} className={cn('h-full rounded-full transition-[width,background-color] duration-[280ms] ease-out', used >= 0.9 ? DOT.limited : 'bg-blue')} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** A command to paste in a terminal. The text shown is the one selected when the browser refuses to copy (plain http). */
function Command({ text }: { text: string }) {
  const t = useT('models.providers');
  const c = useT('common');
  const code = useRef<HTMLElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    getSelection()?.selectAllChildren(code.current!);
    const ok = navigator.clipboard ? await navigator.clipboard.writeText(text).then(() => true, () => false) : document.execCommand('copy');
    if (!ok) return toast.error(c('copyFailed'));
    getSelection()?.removeAllRanges();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="mt-1.5 flex w-fit max-w-full items-start gap-1 rounded-md bg-wash py-1 pr-1 pl-2.5">
      <code ref={code} className="min-w-0 py-0.5 font-mono text-[13px] leading-5 wrap-anywhere select-all">{text}</code>
      <IconButton label={copied ? c('copied') : t('copyCommand')} size={24} onClick={() => void copy()}>
        {copied ? <CheckIcon size={14} weight="bold" className="text-green" /> : <CopyIcon size={14} weight="fill" />}
      </IconButton>
    </div>
  );
}

type Mode = 'add' | 'key' | 'name';

function KeyRow({ provider, admin, agents, compact }: { provider: Provider; admin: boolean; agents: Agent[]; compact?: boolean }) {
  const t = useT('models.providers');
  const f = useFormatter();
  const again = useRefreshProvider();
  const remove = useDeleteProvider();
  const [mode, setMode] = useState<Mode | null>(null);
  const [removing, setRemoving] = useState(false);
  const users = alive(agents).filter((a) => a.providerId === provider.id);
  const about = [provider.baseUrl, provider.keyHint ? t('keyHint', { hint: provider.keyHint }) : provider.vendor === 'custom' && t('noKey')].filter(Boolean);

  return (
    <ProviderLine
      provider={provider}
      about={about.map((x) => <span key={String(x)} className="mr-3 last:mr-0">{x}</span>)}
      action={
        admin && (
          <Menu align="end" trigger={<IconButton label={t('menu', { provider: provider.label })} disabled={again.isPending} aria-busy={again.isPending || undefined}>{again.isPending ? <ArrowClockwiseIcon size={16} weight="bold" className="animate-spin" /> : <DotsThreeIcon size={18} weight="bold" />}</IconButton>}>
            <MenuItem icon={<ArrowClockwiseIcon size={14} weight="bold" />} onSelect={() => again.mutate(provider.id)}>{t('check')}</MenuItem>
            <MenuItem icon={<SwapIcon size={14} weight="bold" />} onSelect={() => setMode('key')}>{t(provider.vendor === 'custom' ? 'address' : 'replace')}</MenuItem>
            <MenuItem icon={<PencilSimpleIcon size={14} weight="fill" />} onSelect={() => setMode('name')}>{t('rename')}</MenuItem>
            <MenuSeparator />
            <MenuItem danger icon={<TrashIcon size={14} weight="fill" />} onSelect={() => setRemoving(true)}>{t('remove')}</MenuItem>
          </Menu>
        )
      }
    >
      {provider.state === 'signed_out' ? <Why>{t('refused')}</Why> : provider.state === 'unreachable' && provider.detail && <Why>{noteText(provider.detail)}</Why>}
      <KeyDialog mode={mode} provider={provider} onClose={() => setMode(null)} compact={compact} />
      {/* The server refuses to remove a provider in use: say it before the person confirms, with the way out. */}
      <Dialog
        open={removing && users.length > 0}
        onOpenChange={setRemoving}
        title={t('inUseTitle', { provider: provider.label })}
        description={t('inUseText', { agents: f.list(users.map((a) => a.name)), count: users.length })}
        className="max-w-[420px]"
        footer={!compact && <Button variant="primary" onClick={() => navigate('/settings/agents')}>{t('seeAgents')}</Button>}
      />
      <ConfirmDialog
        open={removing && !users.length}
        onOpenChange={setRemoving}
        title={t('removeTitle', { provider: provider.label })}
        description={t(provider.keyHint ? 'removeText' : 'removeAddress')}
        action={t('remove')}
        loading={remove.isPending}
        onConfirm={() => remove.mutate(provider.id, { onSuccess: () => toast.ok(t('removed', { provider: provider.label })), onSettled: () => setRemoving(false) })}
      />
    </ProviderLine>
  );
}

/** Adds a key, or changes the key, address or name of one. Closed when `mode` is `null`; the last form stays drawn while the dialog fades. */
function KeyDialog({ mode, provider, onClose, compact }: { mode: Mode | null; provider?: Provider; onClose: () => void; compact?: boolean }) {
  const [last, setLast] = useState<{ mode: Mode; run: number }>({ mode: 'add', run: 0 });
  const [open, setOpen] = useState(false);
  if (open !== !!mode) {
    setOpen(!!mode);
    if (mode) setLast({ mode, run: last.run + 1 });
  }
  return <KeyForm key={last.run} open={open} mode={last.mode} provider={provider} onClose={onClose} compact={compact} />;
}

function KeyForm({ open, mode, provider, onClose, compact }: { open: boolean; mode: Mode; provider?: Provider; onClose: () => void; compact?: boolean }) {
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
  const form = `key-form-${provider?.id ?? 'new'}`;
  const page = KEY_PAGE[vendor];
  const errorOn = (field: 'key' | 'address' | 'name') => (error?.on === field ? error.text : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // React passes the submit of a dialog on to the form it was opened from.
    e.stopPropagation();
    if (busy) return;
    const baseUrl = address.trim();
    if (mode === 'name' && !name.trim()) return setError({ on: 'name', text: t('nameRequired') });
    if (mode !== 'name' && custom && !/^https?:\/\/\S+$/i.test(baseUrl)) return setError({ on: 'address', text: t('addressRequired') });
    if (mode !== 'name' && !custom && !key.trim()) return setError({ on: 'key', text: t('keyRequired') });
    setError(null);
    setBusy(true);
    try {
      let saved: Provider;
      if (mode === 'add') {
        const body: NewProvider = { vendor, label: (custom && name.trim()) || null, key: key.trim() || null, baseUrl: custom ? baseUrl : null };
        saved = await api<Provider>('/providers', { body });
        toast.ok(t('added', { provider: saved.label, count: saved.models.length }), compact ? undefined : { label: t('addAgent'), onClick: () => navigate('/settings/agents') });
      } else {
        const body = mode === 'name' ? { label: name.trim() } : { ...(key.trim() && { key: key.trim() }), ...(custom && { baseUrl }) };
        saved = await api<Provider>(`/providers/${provider!.id}`, { method: 'PATCH', body });
        toast.ok(mode === 'key' && !custom ? t('replaced') : t('saved', { provider: saved.label }));
      }
      qc.setQueryData<Provider[]>(keys.providers, (l) => l && (l.some((p) => p.id === saved.id) ? l.map((p) => (p.id === saved.id ? saved : p)) : [...l, saved]));
      void qc.invalidateQueries({ queryKey: keys.agents });
      onClose();
    } catch (e) {
      // Said here and not in a toast: it is about what was just typed.
      const refused = e instanceof ApiError && e.note.code === 'agent_signed_out';
      setError({ on: mode === 'name' ? 'name' : custom && !refused ? 'address' : 'key', text: refused ? t('refused') : (e as Error).message });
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
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && onClose()}
      title={mode === 'add' ? t('addTitle') : mode === 'name' ? t('renameTitle', { provider: label }) : t(custom ? 'addressTitle' : 'replaceTitle', { provider: label })}
      className="max-w-[440px]"
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{c('cancel')}</Button>
          <Button type="submit" form={form} variant="primary" loading={busy}>{mode === 'add' ? t('add') : mode === 'name' ? t('rename') : custom ? c('save') : t('replace')}</Button>
        </>
      }
    >
      <form id={form} onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
        {mode === 'add' && (
          <Labelled form label={t('vendor')} hint={custom && t('customHint')}>
            <Menu className="w-(--radix-dropdown-menu-trigger-width)" trigger={<Select label={t('vendor')} value={c(`vendor.${vendor}`)} icon={<VendorMark vendor={vendor} size={16} />} />}>
              {VENDORS.map((v) => (
                <MenuItem key={v} icon={<VendorMark vendor={v} size={16} />} checked={v === vendor} onSelect={() => pickVendor(v)}>{c(`vendor.${v}`)}</MenuItem>
              ))}
            </Menu>
          </Labelled>
        )}
        {mode !== 'name' && custom && (
          <Field label={t('address')} hint={t('addressHint')} error={errorOn('address')}>
            <Input autoFocus={mode === 'key'} type="url" inputMode="url" value={address} onChange={(e) => (setAddress(e.target.value), setError(null))} placeholder="http://localhost:11434/v1" aria-invalid={!!errorOn('address') || undefined} spellCheck={false} autoCapitalize="none" autoComplete="off" />
          </Field>
        )}
        {mode !== 'name' && (
          <Field
            label={t('key')}
            error={errorOn('key')}
            hint={
              custom ? t(provider?.keyHint ? 'keyKept' : 'keyOptional')
              : page && t.rich('keyWhere', { site: new URL(page).host, link: (text) => <a href={page} target="_blank" rel="noreferrer" className="text-blue-ink underline decoration-[#a9cbea] underline-offset-2 hover:decoration-current">{text}</a> })
            }
          >
            <PasswordInput autoFocus={!custom} value={key} onChange={(e) => (setKey(e.target.value), setError(null))} aria-invalid={!!errorOn('key') || undefined} autoComplete="off" data-1p-ignore data-lpignore="true" />
          </Field>
        )}
        {(mode === 'name' || (mode === 'add' && custom)) && (
          <Field label={t('name')} hint={mode === 'add' && t('nameHint')} error={errorOn('name')}>
            <Input autoFocus={mode === 'name'} value={name} onChange={(e) => (setName(e.target.value), setError(null))} placeholder={mode === 'add' ? t('namePlaceholder') : undefined} maxLength={60} aria-invalid={!!errorOn('name') || undefined} autoComplete="off" />
          </Field>
        )}
        {mode !== 'name' && <p className="text-[13px] text-soft">{t(custom ? 'safeAddress' : 'safe')}</p>}
      </form>
    </Dialog>
  );
}
