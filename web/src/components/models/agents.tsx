'use client';

import { ArrowDownIcon, ArrowUpIcon, CaretDownIcon, DotsThreeIcon, PencilSimpleIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useId, useState } from 'react';
import { AutoField, LoadError, PageHead, ReadOnlyNote, Row, SaveMark, useSave } from '@/components/settings/parts';
import { proposeAgents } from '@/components/setup/steps';
import { Button, Field, IconButton, Input, Switch, Textarea } from '@/components/ui/controls';
import { ActorAvatar, Empty, Skeleton, VendorMark } from '@/components/ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { keys, useAgents, useCreateAgent, useDeleteAgent, useMe, usePatchAgent, useProviders } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useLabels, useT } from '@/lib/i18n';
import { Link, navigate } from '@/lib/router';
import type { Agent, AgentPatch, Provider } from '@/lib/types';
import { StateLine } from './providers';
import { EffortPicker, Labelled, ModelPicker, Select, useChoiceNames, Value } from './select';
import { alive, effortsOf, freeName, modelOf } from './util';

const TIMEOUTS = [60, 120, 180, 300, 600, 900];
const IDEAS = ['simple', 'risks', 'customer', 'numbers', 'opposite'] as const;
const NAME_MAX = 40;
const ROLE_MAX = 4000;
const EASE = [0.22, 0.8, 0.24, 1] as const;
const FIELDS = 'mt-3 grid gap-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,180px)] @lg:items-end @lg:pl-11 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,200px)_auto]';

/** Who can speak: any number of agents, each with a model, a reasoning level and a role. */
export function AgentsPanel({ compact }: { compact?: boolean }) {
  const t = useT('models.agents');
  const me = useMe();
  const agents = useAgents();
  const providers = useProviders();
  const patch = usePatchAgent();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const admin = me.data?.role === 'admin';
  const ready = agents.data && me.data;
  const error = agents.error ?? me.error;
  const list = alive(agents.data ?? []);
  const usable = (providers.data ?? []).filter((p) => p.state !== 'missing');

  const move = async (from: number, to: number) => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    await qc.cancelQueries({ queryKey: keys.agents });
    qc.setQueryData<Agent[]>(keys.agents, (l) => l?.map((a) => (a.deleted ? a : { ...a, position: next.findIndex((n) => n.id === a.id) })));
    try {
      // One after the other: positions given at the same time could cross.
      for (const [position, a] of next.entries()) if (a.position !== position) await patch.mutateAsync({ id: a.id, position });
    } catch {
      void qc.invalidateQueries({ queryKey: keys.agents });
    }
  };

  const add = admin && usable.length > 0 && (
    <Button onClick={() => setAdding(true)}>
      <PlusIcon size={14} weight="bold" className="text-soft" />
      {t('add')}
    </Button>
  );

  return (
    <>
      {!compact && <PageHead title={t('title')} action={list.length > 0 && add}>{t('intro')}</PageHead>}
      {me.data && !admin && <ReadOnlyNote />}
      {providers.error && !providers.data && (
        <p className="mb-4 flex flex-wrap items-center gap-3 text-sm text-red">
          {providers.error.message}
          <RetryButton loading={providers.isFetching} onClick={() => void providers.refetch()} />
        </p>
      )}
      {!ready && error ? (
        <LoadError error={error} retry={() => void Promise.all([agents.refetch(), me.refetch()])} busy={agents.isFetching || me.isFetching} />
      ) : !ready || (!list.length && providers.isPending) ? (
        <AgentsSkeleton />
      ) : list.length ? (
        <>
          <ul className="border-t border-line">
            {list.map((a, i) => (
              <AgentRow
                key={a.id}
                agent={a}
                others={list}
                providers={providers.data}
                admin={admin}
                compact={compact}
                onUp={i > 0 ? () => void move(i, i - 1) : undefined}
                onDown={i < list.length - 1 ? () => void move(i, i + 1) : undefined}
              />
            ))}
          </ul>
          {!compact && list.filter((a) => a.available).length < 2 && <p className="mt-4 max-w-[62ch] text-[13px] text-soft">{t('needTwo')}</p>}
          {compact && add && <div className="mt-4">{add}</div>}
        </>
      ) : usable.length || !admin ? (
        <NoAgent admin={admin} providers={usable} onAdd={() => setAdding(true)} />
      ) : (
        !compact && <Empty title={t('noProviderTitle')} action={<Button variant="primary" onClick={() => navigate('/settings/models')}>{t('goProviders')}</Button>}>{t('noProviderText')}</Empty>
      )}
      <AddAgent open={adding} onClose={() => setAdding(false)} providers={usable} taken={list.map((a) => a.name)} />
    </>
  );
}

function RetryButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return <Button size="sm" loading={loading} onClick={onClick}>{useT('common')('retry')}</Button>;
}

/** Nobody yet: one click gives an agent to each provider that answers. */
function NoAgent({ admin, providers, onAdd }: { admin: boolean; providers: Provider[]; onAdd: () => void }) {
  const t = useT('models.agents');
  const create = useCreateAgent();
  const [busy, setBusy] = useState(false);
  const up = providers.filter((p) => p.state === 'ok');
  const addEach = async () => {
    setBusy(true);
    let count = 0;
    try {
      for (const agent of proposeAgents(up)) {
        await create.mutateAsync(agent);
        count++;
      }
    } catch {
      // Already said by a toast. Those created before it stay.
    }
    if (count) toast.ok(t('addedMany', { count }));
    setBusy(false);
  };
  return (
    <Empty
      title={t('emptyTitle')}
      action={
        admin && (
          <div className="flex flex-wrap justify-center gap-2">
            {up.length > 1 && <Button variant="primary" loading={busy} onClick={() => void addEach()}>{t('addEach', { count: up.length })}</Button>}
            <Button variant={up.length > 1 ? 'secondary' : 'primary'} disabled={busy} onClick={onAdd}>{t('add')}</Button>
          </div>
        )
      }
    >
      {t('emptyText')}
    </Empty>
  );
}

function useAgentField(agent: Agent) {
  const qc = useQueryClient();
  const patch = usePatchAgent();
  const { state, run } = useSave();
  /** `also`: what the server will change with it, shown at once. */
  const save = async (v: AgentPatch, also: Partial<Agent> = {}) => {
    const next = { ...v, ...also } as Partial<Agent>;
    const before = Object.fromEntries(Object.keys(next).map((k) => [k, agent[k as keyof Agent]])) as Partial<Agent>;
    const write = (p: Partial<Agent>) => qc.setQueryData<Agent[]>(keys.agents, (l) => l?.map((a) => (a.id === agent.id ? { ...a, ...p } : a)));
    // A read already on its way would bring the old value back over the new one.
    await qc.cancelQueries({ queryKey: keys.agents });
    return run(() => write(next), () => write(before), () => patch.mutateAsync({ id: agent.id, ...v }));
  };
  return { state, save };
}

function AgentRow({ agent, others, providers, admin, compact, onUp, onDown }: {
  agent: Agent;
  others: Agent[];
  /** Missing while they load. */
  providers: Provider[] | undefined;
  admin: boolean;
  compact?: boolean;
  onUp?: () => void;
  onDown?: () => void;
}) {
  const t = useT('models.agents');
  const names = useChoiceNames();
  const { effort: effortName } = useLabels();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** Says that changing the model also changed the reasoning, until the next choice. */
  const [note, setNote] = useState('');
  const panel = useId();
  const remove = useDeleteAgent();
  const { state, save } = useAgentField(agent);
  const provider = providers?.find((p) => p.id === agent.providerId);
  const ready = !!providers;

  const rename = () => {
    setOpen(true);
    // The field exists once the panel is drawn.
    setTimeout(() => document.getElementById(panel)?.querySelector<HTMLInputElement>('input')?.select(), 50);
  };
  const pickModel = async (model: string | null) => {
    setNote('');
    const lost = !!agent.effort && !effortsOf(provider, model).includes(agent.effort);
    if ((await save(lost ? { model, effort: null } : { model })) && lost)
      setNote(t('effortReset', { model: modelOf(provider, model)?.name ?? names.model(provider, model), effort: effortName(agent.effort!) }));
  };

  return (
    <motion.li layout="position" transition={{ duration: 0.24, ease: EASE }} className="border-b border-line bg-paper py-4">
      <div className="flex items-center gap-3">
        <ActorAvatar kind="agent" id={agent.id} size={32} />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-[550]"><span className="min-w-0 truncate">{agent.name}</span><SaveMark state={state} /></h2>
          <AgentState agent={agent} provider={provider} ready={ready} fixable={admin && !compact} />
        </div>
        {admin ? (
          <>
            <Switch label={t('toggle', { name: agent.name })} checked={agent.enabled} onCheckedChange={(enabled) => void save({ enabled })} />
            <Menu align="end" trigger={<IconButton label={t('menu', { name: agent.name })}><DotsThreeIcon size={18} weight="bold" /></IconButton>}>
              {onUp && <MenuItem icon={<ArrowUpIcon size={14} weight="bold" />} onSelect={onUp}>{t('moveUp')}</MenuItem>}
              {onDown && <MenuItem icon={<ArrowDownIcon size={14} weight="bold" />} onSelect={onDown}>{t('moveDown')}</MenuItem>}
              <MenuItem icon={<PencilSimpleIcon size={14} weight="fill" />} onSelect={rename}>{t('rename')}</MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<TrashIcon size={14} weight="fill" />} onSelect={() => setDeleting(true)}>{t('delete')}</MenuItem>
            </Menu>
          </>
        ) : (
          <span className="text-sm text-soft">{t(agent.enabled ? 'on' : 'off')}</span>
        )}
      </div>
      <div className={FIELDS}>
        <Labelled label={t('model')}>
          {admin ? (
            <ModelPicker label={t('modelOf', { name: agent.name })} provider={provider} value={agent.model} ready={ready} onPick={(id) => void pickModel(id)} />
          ) : (
            <Value ready={ready}>{names.model(provider, agent.model)}</Value>
          )}
        </Labelled>
        <Labelled label={t('effort')}>
          {admin ? (
            <EffortPicker label={t('effortOf', { name: agent.name })} provider={provider} model={agent.model} value={agent.effort} ready={ready} onPick={(effort) => (setNote(''), void save({ effort }))} />
          ) : (
            <Value ready={ready}>{names.effort(provider, agent.model, agent.effort)}</Value>
          )}
        </Labelled>
        <Button variant="ghost" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} className="-ml-2 justify-self-start px-2 font-[400] text-soft @2xl:ml-0 pointer-coarse:h-10">
          {t('details')}
          <CaretDownIcon size={12} weight="bold" className={cn('text-faint transition-transform duration-200 ease-out', open && 'rotate-180')} />
        </Button>
      </div>
      <p role="status" className={cn('text-[13px] text-soft @lg:pl-11', note && 'mt-2')}>{note}</p>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={panel}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE }}
            // 4 px on each side: the focus ring of the fields is not cut.
            className="-mx-1 -mb-4 overflow-hidden px-1"
          >
            <div className="mt-4 border-t border-line @lg:ml-11">
              <AgentDetails agent={agent} others={others} providers={providers ?? []} admin={admin} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('deleteTitle', { name: agent.name })}
        description={t('deleteText')}
        action={t('delete')}
        loading={remove.isPending}
        onConfirm={() => remove.mutate(agent.id, { onSuccess: () => toast.ok(t('deleted', { name: agent.name })), onSettled: () => setDeleting(false) })}
      />
    </motion.li>
  );
}

/** Which provider answers for it, and whether it does. */
function AgentState({ agent, provider, ready, fixable }: { agent: Agent; provider: Provider | undefined; ready: boolean; fixable: boolean }) {
  const t = useT('models.agents');
  if (!ready) return <Skeleton className="my-[3px] h-3.5 w-44" />;
  // The provider answers, yet this agent cannot: its own reason, such as a model that was withdrawn.
  const own = agent.enabled && !agent.available && agent.unavailable && (!provider || provider.state === 'ok');
  const broken = provider && ['signed_out', 'missing', 'unreachable'].includes(provider.state);
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 text-[13px] text-soft">
      {provider && <span className="min-w-0 truncate">{provider.label}</span>}
      {own ? <span className="min-w-0 text-red">{noteText(agent.unavailable!)}</span> : provider && <StateLine provider={provider} brief />}
      {broken && fixable && <Link href="/settings/models" className="text-blue-ink underline decoration-[#a9cbea] underline-offset-2 hover:decoration-current">{t('fix')}</Link>}
    </div>
  );
}

function useDuration() {
  const t = useT('models.agents');
  return (s: number) => (s % 60 ? t('seconds', { count: s }) : t('minutes', { count: s / 60 }));
}

function AgentDetails({ agent, others, providers, admin }: { agent: Agent; others: Agent[]; providers: Provider[]; admin: boolean }) {
  const t = useT('models.agents');
  const duration = useDuration();
  const name = useAgentField(agent);
  const via = useAgentField(agent);
  const timeout = useAgentField(agent);
  const role = useAgentField(agent);
  const times = [...new Set([...TIMEOUTS, agent.timeoutS])].sort((a, b) => a - b);
  const provider = providers.find((p) => p.id === agent.providerId);

  if (!admin) {
    return (
      <>
        <Row label={t('timeout')}><p className="text-sm text-soft">{duration(agent.timeoutS)}</p></Row>
        <Row label={t('role')} stack><p className="text-sm whitespace-pre-wrap text-soft">{agent.instructions || t('noRole')}</p></Row>
      </>
    );
  }
  return (
    <>
      <Row label={t('role')} hint={t('roleHint')} mark={<SaveMark state={role.state} />} stack>
        <AutoField multiline aria-label={t('roleOf', { name: agent.name })} placeholder={t('rolePlaceholder')} maxLength={ROLE_MAX} value={agent.instructions} onSave={(instructions) => role.save({ instructions })} />
        {!agent.instructions && <Ideas onPick={(instructions) => void role.save({ instructions })} />}
      </Row>
      <Row label={t('timeout')} hint={t('timeoutHint')} mark={<SaveMark state={timeout.state} />}>
        <Menu align="end" trigger={<Select label={t('timeoutOf', { name: agent.name })} value={duration(agent.timeoutS)} className="@lg:w-40" />}>
          {times.map((s) => <MenuItem key={s} checked={s === agent.timeoutS} onSelect={() => s !== agent.timeoutS && void timeout.save({ timeoutS: s })}>{duration(s)}</MenuItem>)}
        </Menu>
      </Row>
      <Row label={t('name')} hint={t('nameHint')} mark={<SaveMark state={name.state} />}>
        <AutoField
          required
          aria-label={t('name')}
          maxLength={NAME_MAX}
          autoComplete="off"
          value={agent.name}
          // Two agents with one name cannot be told apart in a mention: the second takes a number.
          onSave={(v) => name.save({ name: freeName(others.filter((a) => a.id !== agent.id).map((a) => a.name), v) })}
          className="@lg:w-56"
        />
      </Row>
      <Row label={t('provider')} hint={t('providerHint')} mark={<SaveMark state={via.state} />}>
        <ProviderPicker
          label={t('providerOf', { name: agent.name })}
          providers={providers.filter((p) => p.state !== 'missing' || p === provider)}
          value={provider}
          className="@lg:w-56"
          onPick={(p) => void via.save({ providerId: p.id, model: null, effort: null }, { vendor: p.vendor })}
        />
      </Row>
    </>
  );
}

function ProviderPicker({ label, providers, value, onPick, className }: { label: string; providers: Provider[]; value: Provider | undefined; onPick: (p: Provider) => void; className?: string }) {
  return (
    <Menu
      className="w-(--radix-dropdown-menu-trigger-width) min-w-72"
      trigger={<Select label={label} value={value?.label ?? ''} icon={value && <VendorMark vendor={value.vendor} size={16} />} className={className} />}
    >
      {providers.map((p) => (
        <MenuItem key={p.id} icon={<VendorMark vendor={p.vendor} size={16} />} checked={p.id === value?.id} onSelect={() => p.id !== value?.id && onPick(p)}>
          <span className="block truncate">{p.label}</span>
          <StateLine provider={p} />
        </MenuItem>
      ))}
    </Menu>
  );
}

/** Ready-made roles, to start from: each one fills the field, which stays editable. */
function Ideas({ onPick }: { onPick: (text: string) => void }) {
  const t = useT('models');
  return (
    <div role="group" aria-label={t('agents.ideas')} className="mt-2 flex flex-wrap gap-1.5">
      {IDEAS.map((i) => (
        <Button key={i} size="sm" className="h-auto min-h-7 max-w-full py-1 text-left font-[400] whitespace-normal" onClick={() => onPick(t(`ideas.${i}`))}>{t(`ideas.${i}`)}</Button>
      ))}
    </div>
  );
}

type AddProps = { open: boolean; onClose: () => void; providers: Provider[]; taken: string[] };

function AddAgent(p: AddProps) {
  // A new form each time it opens, kept while the dialog fades.
  const [{ run, open }, set] = useState({ run: 0, open: false });
  if (open !== p.open) set({ run: p.open ? run + 1 : run, open: p.open });
  return <AddAgentForm key={run} {...p} />;
}

function AddAgentForm({ open, onClose, providers, taken }: AddProps) {
  const t = useT('models.agents');
  const c = useT('common');
  const create = useCreateAgent();
  const id = useId();
  const [providerId, setProviderId] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [instructions, setInstructions] = useState('');
  const provider = providers.find((p) => p.id === providerId) ?? providers.find((p) => p.state === 'ok') ?? providers[0];
  const chosen = model ? (modelOf(provider, model)?.name ?? model) : '';
  // Follows the choices until someone writes a name.
  const usual = provider ? proposeAgents([{ ...provider, state: 'ok' }])[0].name : '';
  const name = typed ?? freeName(taken, ...(chosen ? [chosen] : [usual, modelOf(provider, null)?.name ?? ''])).slice(0, NAME_MAX);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!provider || !name.trim() || create.isPending) return;
    const final = freeName(taken, name.trim());
    try {
      await create.mutateAsync({ name: final, providerId: provider.id, model, effort, instructions: instructions.trim() });
    } catch {
      return; // Said by a toast; what was typed stays.
    }
    toast.ok(t('added', { name: final }));
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t('add')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{c('cancel')}</Button>
          <Button type="submit" form={id} variant="primary" disabled={!provider || !name.trim()} loading={create.isPending}>{t('add')}</Button>
        </>
      }
    >
      <form id={id} onSubmit={(e) => void submit(e)} className="@container space-y-4">
        <Labelled form label={t('provider')} hint={provider && <StateLine provider={provider} />}>
          <ProviderPicker
            label={t('provider')}
            providers={providers}
            value={provider}
            onPick={(p) => {
              setProviderId(p.id);
              setModel(null);
              setEffort(null);
            }}
          />
        </Labelled>
        <div className="grid gap-4 @sm:grid-cols-[minmax(0,1fr)_minmax(0,160px)]">
          <Labelled form label={t('model')}>
            <ModelPicker
              label={t('model')}
              provider={provider}
              value={model}
              onPick={(m) => {
                setModel(m);
                if (effort && !effortsOf(provider, m).includes(effort)) setEffort(null);
              }}
            />
          </Labelled>
          <Labelled form label={t('effort')}>
            <EffortPicker label={t('effort')} provider={provider} model={model} value={effort} onPick={setEffort} />
          </Labelled>
        </div>
        <Field label={t('name')} hint={t('nameHint')}>
          <Input value={name} onChange={(e) => setTyped(e.target.value)} onBlur={() => !typed?.trim() && setTyped(null)} maxLength={NAME_MAX} autoComplete="off" />
        </Field>
        <div>
          <Field label={t('role')} hint={t('roleOptional')}>
            <Textarea value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder={t('rolePlaceholder')} maxLength={ROLE_MAX} />
          </Field>
          {!instructions.trim() && <Ideas onPick={setInstructions} />}
        </div>
      </form>
    </Dialog>
  );
}

const AgentsSkeleton = () => (
  <div className="border-t border-line" aria-busy>
    {[0, 1, 2].map((i) => (
      <div key={i} className="border-b border-line py-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-8 shrink-0" />
          <div className="flex-1 space-y-1.5 py-[1.5px]">
            <Skeleton className="w-20" />
            <Skeleton className="h-3.5 w-44 max-w-full" />
          </div>
          <Skeleton className="h-[18px] w-[30px] rounded-full" />
          <Skeleton className="size-7" />
        </div>
        <div className={FIELDS}>
          {['w-14', 'w-16'].map((w) => (
            <div key={w}>
              <Skeleton className={cn('mt-[3px] mb-[6.5px] h-3.5', w)} />
              <Skeleton className="h-8 w-full pointer-coarse:h-10" />
            </div>
          ))}
          <Skeleton className="h-8 w-36 pointer-coarse:h-10" />
        </div>
      </div>
    ))}
  </div>
);
