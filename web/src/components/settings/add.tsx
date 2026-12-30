import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/controls';
import { Mark } from '@/components/ui/display';
import { Dialog } from '@/components/ui/overlay';
import { Picker } from '@/components/ui/picker';
import { ApiError, useCreateAgent, useSaveKey } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useT } from '@/lib/i18n';
import type { Agent, Provider, Vendor } from '@/lib/types';
import { Repair } from './command';
import { newAgent, planName, works } from './rules';
import { Disconnect } from './sign-in';

/** Where each company hands out keys. */
const KEY_PAGE: Partial<Record<Vendor, string>> = {
  anthropic: 'https://platform.claude.com/settings/keys',
  openai: 'https://platform.openai.com/settings/organization/api-keys',
  google: 'https://aistudio.google.com/apikeys',
  meta: 'https://dev.meta.ai',
  xai: 'https://console.x.ai/team/default/api-keys',
  mistral: 'https://console.mistral.ai/api-keys',
  openrouter: 'https://openrouter.ai/settings/keys',
};
const COMPANIES: Vendor[] = ['anthropic', 'openai', 'google', 'meta', 'xai', 'mistral', 'openrouter', 'custom'];

/** One more model: through a plan, a key that is already there, or a new key. */
export function AddModel({
  open,
  onOpenChange,
  providers,
  agents,
  onSignIn,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: Provider[];
  agents: Agent[];
  onSignIn: (p: Provider) => void;
}) {
  const t = useT('settings');
  const create = useCreateAgent();
  const add = (p: Provider) => create.mutate(newAgent(p, agents), { onSuccess: () => onOpenChange(false) });
  const lines = { agents, onSignIn, onAdd: add, adding: create.isPending ? create.variables.providerId : null };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('add')}>
      {/* On a first start the page itself shows the plans. */}
      {agents.length > 0 && (
        <>
          <h3 className="font-semibold">{t('fromPlan')}</h3>
          <p className="mt-0.5 text-[13px] text-soft">{t('fromPlanText')}</p>
          <Sources {...lines} className="mt-2 mb-7" providers={providers.filter((p) => p.access === 'subscription')} />
        </>
      )}
      <h3 className="font-semibold">{t('fromKey')}</h3>
      <p className="mt-0.5 text-[13px] text-soft">{t('fromKeyText')}</p>
      {/* A key that is refused is replaced on the line of its model. */}
      <Sources {...lines} className="mt-2" providers={providers.filter((p) => p.access === 'api_key' && works(p))} />
      <div className="mt-4">
        <KeyForm
          company={COMPANIES.find((v) => !agents.some((a) => a.vendor === v))}
          busy={create.isPending}
          onSaved={add}
        />
      </div>
    </Dialog>
  );
}

/** Plans and keys, each with the one thing to do: add a model, sign in, or install its tool. */
export function Sources({
  providers,
  agents,
  adding,
  onAdd,
  onSignIn,
  className,
}: {
  providers: Provider[];
  agents: Agent[];
  /** The one that a model is being added from. */
  adding: string | null;
  onAdd: (p: Provider) => void;
  onSignIn: (p: Provider) => void;
  className?: string;
}) {
  const used = (p: Provider) => agents.some((a) => a.providerId === p.id);
  // What can be added first, then what only needs to sign in, what takes part already, and what does not work.
  const rank = (p: Provider) => (works(p) ? (used(p) ? 2 : 0) : p.state === 'signed_out' ? 1 : 3);
  return (
    <ul className={className}>
      {providers
        .toSorted((a, b) => rank(a) - rank(b))
        .map((p) => (
          <Source
            key={p.id}
            provider={p}
            used={used(p)}
            agents={agents}
            loading={adding === p.id}
            onAdd={() => onAdd(p)}
            onSignIn={() => onSignIn(p)}
          />
        ))}
    </ul>
  );
}

function Source({
  provider: p,
  used,
  agents,
  loading,
  onAdd,
  onSignIn,
}: {
  provider: Provider;
  used: boolean;
  agents: Agent[];
  loading: boolean;
  onAdd: () => void;
  onSignIn: () => void;
}) {
  const t = useT('settings');
  const [repairing, setRepairing] = useState(false);
  const key = p.access === 'api_key';
  const name = !key ? planName(p) : p.vendor === 'custom' ? t('vendors.custom') : p.label;
  const about = !key
    ? name !== p.label && t('through', { tool: p.label })
    : (p.baseUrl ?? (p.keyHint && t('keyEnds', { hint: p.keyHint })));
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-2.5">
        <Mark vendor={p.vendor} size={20} />
        <p className="min-w-0 flex-1 wrap-anywhere">
          {name} <span className="text-[13px] text-soft max-md:block">{about}</span>
        </p>
        {/* Without a model, it has no line of its own to leave it from. */}
        {works(p) && !used && <Disconnect provider={p} agents={agents} />}
        {works(p) ? (
          <Button
            variant={used ? 'quiet' : 'secondary'}
            className={cn(used && '-mr-3')}
            loading={loading}
            onClick={onAdd}
          >
            {t(used ? 'addAnother' : 'addThis')}
          </Button>
        ) : p.state === 'signed_out' ? (
          <Button onClick={onSignIn}>{t('signIn')}</Button>
        ) : (
          <Button variant="quiet" className="-mr-3" aria-expanded={repairing} onClick={() => setRepairing(!repairing)}>
            {t(p.state === 'missing' ? 'howToInstall' : 'whyNot')}
          </Button>
        )}
      </div>
      {(p.state === 'missing' || p.state === 'unreachable') && repairing && (
        <div className="flex animate-rise flex-wrap gap-2 pt-1 pb-2 pl-[30px]">
          <p className="basis-full text-[13px] text-soft">
            {p.state === 'unreachable' && p.detail ? noteText(p.detail) : t('terminal')}
          </p>
          <Repair provider={p} />
        </div>
      )}
    </li>
  );
}

/** The key of a company, or the address of a server. It is checked before it is saved. `provider`: only another key. */
export function KeyForm({
  provider,
  company = 'anthropic',
  busy,
  onSaved,
}: {
  provider?: Provider;
  company?: Vendor;
  busy?: boolean;
  onSaved: (p: Provider) => void;
}) {
  const t = useT('settings');
  const save = useSaveKey(provider);
  const [vendor, setVendor] = useState(provider?.vendor ?? company);
  const [key, setKey] = useState('');
  const [address, setAddress] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const checking = useRef<AbortController>(null);
  const own = vendor === 'custom';
  const page = KEY_PAGE[vendor];

  const { error } = save;
  const refused = error instanceof ApiError && error.note.code === 'agent_signed_out';
  const onAddress = own && !provider && !refused;
  const message = refused ? t('keyRefused', { vendor, name: t(`vendors.${vendor}`) }) : error?.message;
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus();
  }, [error]);
  // A check can take 20 seconds. It stops with the window, and nothing is saved.
  useEffect(() => () => checking.current?.abort(), []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (save.isPending || busy) return;
    checking.current = new AbortController();
    const { signal } = checking.current;
    save.mutate({ vendor, key, baseUrl: own ? address : null, signal }, { onSuccess: onSaved });
  };

  return (
    <form
      ref={form}
      noValidate
      onSubmit={submit}
      className={cn('grid gap-4', !provider && 'sm:grid-cols-[168px_1fr] sm:*:nth-3:col-span-full')}
    >
      {!provider && (
        <Field label={t('vendor')}>
          {(control) => (
            <Picker
              id={control.id}
              className="w-full"
              label={t('vendor')}
              value={vendor}
              groups={[
                { options: COMPANIES.map((v) => ({ value: v, label: t(`vendors.${v}`), icon: <Mark vendor={v} /> })) },
              ]}
              // A key pasted for one company is never sent to another.
              onPick={(v) => (setVendor(v as Vendor), setKey(''), save.reset())}
            />
          )}
        </Field>
      )}
      {own && !provider && (
        <Field label={t('address')} hint={t('addressHint')} error={onAddress ? message : null}>
          {(control) => (
            <Input
              {...control}
              type="url"
              value={address}
              onChange={(e) => (setAddress(e.target.value), save.reset())}
              placeholder="http://localhost:11434/v1"
              autoComplete="off"
              spellCheck={false}
            />
          )}
        </Field>
      )}
      <Field
        label={t('key')}
        error={onAddress ? null : message}
        hint={
          own
            ? t('keyOptional')
            : t.rich('keyWhere', {
                site: page ? new URL(page).host : '',
                a: (site) => (
                  <a
                    href={page}
                    target="_blank"
                    rel="noreferrer"
                    className="text-blue-ink underline underline-offset-3"
                  >
                    {site}
                  </a>
                ),
              })
        }
      >
        {(control) => (
          <Input
            {...control}
            type="password"
            value={key}
            onChange={(e) => (setKey(e.target.value), save.reset())}
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
          />
        )}
      </Field>
      <Button type="submit" variant="primary" className="justify-self-start" loading={save.isPending || busy}>
        {t(provider ? 'replaceKey' : 'addThis')}
      </Button>
    </form>
  );
}
