import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button, Field, Input, Select } from '@/components/ui/controls';
import { Mark } from '@/components/ui/display';
import { Dialog } from '@/components/ui/overlay';
import { ApiError, useAddProvider, useCreateAgent, usePatchProvider } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useT } from '@/lib/i18n';
import type { Agent, Provider, Vendor } from '@/lib/types';
import { Repair } from './command';
import { newAgent } from './rules';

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
const works = (p: Provider) => p.state === 'ok' || p.state === 'limited' || p.state === 'unchecked';

/** One more model: through a plan of this computer, a key that is already there, or a new key. */
export function AddModel({
  open,
  onOpenChange,
  providers,
  agents,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: Provider[];
  agents: Agent[];
}) {
  const t = useT('settings');
  const create = useCreateAgent();
  const add = (p: Provider) => create.mutate(newAgent(p, agents), { onSuccess: () => onOpenChange(false) });
  const sources = (list: Provider[]) => (
    <ul className="mt-2">
      {list.map((p) => (
        <Source
          key={p.id}
          provider={p}
          used={agents.some((a) => a.providerId === p.id)}
          loading={create.isPending && create.variables.providerId === p.id}
          onAdd={() => add(p)}
        />
      ))}
    </ul>
  );
  // What can be added first, then what takes part already, then what does not work yet.
  const rank = (p: Provider) => (!works(p) ? 2 : agents.some((a) => a.providerId === p.id) ? 1 : 0);
  const plans = providers.filter((p) => p.access === 'subscription').sort((a, b) => rank(a) - rank(b));
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('add')}>
      <h3 className="font-semibold">{t('fromPlan')}</h3>
      <p className="mt-0.5 text-[15px] text-soft">{t('fromPlanText')}</p>
      {sources(plans)}
      <h3 className="mt-7 font-semibold">{t('fromKey')}</h3>
      <p className="mt-0.5 text-[15px] text-soft">{t('fromKeyText')}</p>
      {/* A key that is refused is replaced on the line of its model. */}
      {sources(providers.filter((p) => p.access === 'api_key' && works(p)))}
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

function Source({
  provider: p,
  used,
  loading,
  onAdd,
}: {
  provider: Provider;
  used: boolean;
  loading: boolean;
  onAdd: () => void;
}) {
  const t = useT('settings');
  const [repairing, setRepairing] = useState(false);
  const about = p.access === 'api_key' ? (p.baseUrl ?? (p.keyHint && t('keyEnds', { hint: p.keyHint }))) : p.plan;
  return (
    <li className="py-1.5">
      <div className="flex items-center gap-3">
        <Mark vendor={p.vendor} />
        <p className="min-w-0 flex-1 truncate text-[16px]">
          {p.vendor === 'custom' ? t('vendors.custom') : p.label} <span className="text-[15px] text-soft">{about}</span>
        </p>
        {works(p) ? (
          <Button
            variant={used ? 'quiet' : 'secondary'}
            className={cn(used && '-mr-3')}
            loading={loading}
            onClick={onAdd}
          >
            {t(used ? 'addAnother' : 'addThis')}
          </Button>
        ) : (
          <Button variant="quiet" className="-mr-3" aria-expanded={repairing} onClick={() => setRepairing(!repairing)}>
            {t(p.state === 'missing' ? 'howToInstall' : p.state === 'signed_out' ? 'howToSignIn' : 'whyNot')}
          </Button>
        )}
      </div>
      {!works(p) && repairing && (
        <div className="flex animate-rise flex-wrap gap-2 pt-1 pb-2 pl-8">
          <p className="basis-full text-[15px] text-soft">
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
  const add = useAddProvider();
  const replace = usePatchProvider();
  const save = provider ? replace : add;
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
    if (provider) replace.mutate({ id: provider.id, key, signal }, { onSuccess: onSaved });
    else add.mutate({ vendor, key, baseUrl: own ? address : null, signal }, { onSuccess: onSaved });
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
            <Select
              {...control}
              className="w-full"
              value={vendor}
              // A key pasted for one company is never sent to another.
              onChange={(e) => (setVendor(e.target.value as Vendor), setKey(''), save.reset())}
            >
              {COMPANIES.map((v) => (
                <option key={v} value={v}>
                  {t(`vendors.${v}`)}
                </option>
              ))}
            </Select>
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
