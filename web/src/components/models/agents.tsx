'use client';

import {
  ArrowDownIcon,
  ArrowUpIcon,
  CaretDownIcon,
  DotsSixVerticalIcon,
  DotsThreeIcon,
  PencilSimpleIcon,
  PlusIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { AnimatePresence, motion, Reorder, useDragControls } from 'motion/react';
import { type FormEvent, useId, useState } from 'react';
import {
  AutoField,
  LoadError,
  PageHead,
  ReadOnlyNote,
  SaveMark,
  SettingRow,
  useSave,
} from '@/components/settings/parts';
import { proposeAgents } from '@/components/setup/steps';
import { Button, Field, IconButton, Input, Switch, Textarea } from '@/components/ui/controls';
import { ActorAvatar, Empty, Skeleton, VendorMark } from '@/components/ui/display';
import { ConfirmDialog, Dialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import {
  useAgents,
  useCreateAgent,
  useDeleteAgent,
  useMe,
  useMoveAgent,
  usePatchAgent,
  useProviders,
} from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useT, useWords } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import { Link, navigate } from '@/lib/router';
import type { Agent, AgentPatch, Provider } from '@/lib/types';
import { useRowFocus } from './focus';
import { StateLine, useOrigin } from './providers';
import { EffortPicker, Labelled, LINK, ModelPicker, Select, useChoiceNames, Value } from './select';
import { alive, effortsOf, freeName, modelOf, moved, needsModel } from './util';

const TIMEOUTS = [60, 120, 180, 300, 600, 900];
const IDEAS = ['simple', 'risks', 'customer', 'numbers', 'opposite'] as const;
const NAME_MAX = 40;
const ROLE_MAX = 4000;
const FIELDS =
  'mt-3 grid gap-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,220px)] @lg:items-end @lg:pl-11 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,220px)_auto]';

/** Who can speak: any number of agents, each with a model, a reasoning level and a role. */
export function AgentsPanel({ compact }: { compact?: boolean }) {
  const t = useT('models.agents');
  const me = useMe();
  const agents = useAgents();
  const providers = useProviders();
  const place = useMoveAgent();
  /** Ids in the order drawn while a row is dragged. */
  const [dragged, setDragged] = useState<string[] | null>(null);
  const [adding, setAdding] = useState(false);
  const admin = me.data?.role === 'admin';
  const ready = agents.data && me.data;
  const error = agents.error ?? me.error;
  const saved = alive(agents.data ?? []);
  const list = dragged ? dragged.flatMap((id) => saved.find((a) => a.id === id) ?? []) : saved;
  const ids = list.map((a) => a.id);
  const box = useRowFocus(saved.map((a) => a.id));
  const usable = (providers.data ?? []).filter((p) => p.state !== 'missing');

  const move = (from: number, to: number) => {
    const id = ids[from];
    if (id) place.mutate({ id, order: moved(ids, from, to) });
  };
  const drop = (id: string) => {
    if (!dragged) return;
    // The order drawn stays until the saved one is the same.
    const done = () => setDragged((now) => (now === dragged ? null : now));
    if (dragged.join() === saved.map((a) => a.id).join()) done();
    else place.mutate({ id, order: dragged }, { onSettled: done });
  };

  const add = admin && usable.length > 0 && (
    <Button onClick={() => setAdding(true)}>
      <PlusIcon size={14} weight="bold" className="text-soft" />
      {t('add')}
    </Button>
  );

  return (
    <div ref={box}>
      {!compact && (
        <PageHead title={t('title')} action={list.length > 0 && add}>
          {t('intro')}
        </PageHead>
      )}
      {me.data && !admin && <ReadOnlyNote />}
      {providers.error && !providers.data && (
        <p className="mb-4 flex flex-wrap items-center gap-3 text-sm text-red">
          {providers.error.message}
          <RetryButton loading={providers.isFetching} onClick={() => void providers.refetch()} />
        </p>
      )}
      {!ready && error ? (
        <LoadError
          error={error}
          retry={() => void Promise.all([agents.refetch(), me.refetch()])}
          busy={agents.isFetching || me.isFetching}
        />
      ) : !ready || (!list.length && providers.isPending) ? (
        <AgentsSkeleton />
      ) : list.length ? (
        <>
          <Reorder.Group axis="y" values={ids} onReorder={setDragged} className="border-t border-line">
            {list.map((a, i) => (
              <AgentRow
                key={a.id}
                agent={a}
                others={list}
                providers={providers.data}
                admin={admin}
                compact={compact}
                onDrop={admin && list.length > 1 ? () => drop(a.id) : undefined}
                onUp={i > 0 ? () => move(i, i - 1) : undefined}
                onDown={i < list.length - 1 ? () => move(i, i + 1) : undefined}
              />
            ))}
          </Reorder.Group>
          {!compact && list.length > 1 && <p className="mt-4 max-w-[62ch] text-[13px] text-soft">{t('orderHint')}</p>}
          {!compact && list.filter((a) => a.available).length < 2 && (
            <p className="mt-2 max-w-[62ch] text-[13px] text-soft">{t('needTwo')}</p>
          )}
          {compact && add && <div className="mt-4">{add}</div>}
        </>
      ) : usable.length || !admin ? (
        <NoAgent admin={admin} providers={usable} onAdd={() => setAdding(true)} />
      ) : (
        !compact && (
          <Empty
            title={t('noProviderTitle')}
            action={
              <Button variant="primary" onClick={() => navigate('/settings/models')}>
                {t('goProviders')}
              </Button>
            }
          >
            {t('noProviderText')}
          </Empty>
        )
      )}
      <AddAgent open={adding} onClose={() => setAdding(false)} providers={usable} taken={list.map((a) => a.name)} />
    </div>
  );
}

function RetryButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return (
    <Button size="sm" loading={loading} onClick={onClick}>
      {useT('common')('retry')}
    </Button>
  );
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
            {up.length > 1 && (
              <Button variant="primary" loading={busy} onClick={() => void addEach()}>
                {t('addEach', { count: up.length })}
              </Button>
            )}
            <Button data-add variant={up.length > 1 ? 'secondary' : 'primary'} disabled={busy} onClick={onAdd}>
              {t('add')}
            </Button>
          </div>
        )
      }
    >
      {t('emptyText')}
    </Empty>
  );
}

function useAgentField(agent: Agent) {
  const patch = usePatchAgent();
  const { state, run } = useSave();
  return { state, save: (v: AgentPatch) => run(() => patch.mutateAsync({ id: agent.id, ...v })) };
}

function AgentRow({
  agent,
  others,
  providers,
  admin,
  compact,
  onDrop,
  onUp,
  onDown,
}: {
  agent: Agent;
  others: Agent[];
  /** Missing while they load. */
  providers: Provider[] | undefined;
  admin: boolean;
  compact?: boolean;
  /** The row can be dragged, and was just let go. */
  onDrop?: () => void;
  onUp?: () => void;
  onDown?: () => void;
}) {
  const t = useT('models.agents');
  const names = useChoiceNames();
  const drag = useDragControls();
  const { effort: effortName } = useWords();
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
    setTimeout(() => document.getElementById(`${panel}-name`)?.querySelector('input')?.select(), 50);
  };
  const pickModel = async (model: string | null) => {
    setNote('');
    const lost = !!agent.effort && !effortsOf(provider, model).includes(agent.effort);
    if ((await save(lost ? { model, effort: null } : { model })) && lost)
      setNote(
        t('effortReset', {
          model: modelOf(provider, model)?.name ?? names.model(provider, model),
          effort: effortName(agent.effort!),
        }),
      );
  };

  return (
    <Reorder.Item
      value={agent.id}
      layout="position"
      // Motion would let the keyboard grab the row without saving its new place: the menu moves it.
      tabIndex={undefined}
      dragListener={false}
      dragControls={drag}
      onDragEnd={onDrop}
      transition={{ duration: 0.24, ease: EASE }}
      className="group/agent relative border-b border-line bg-paper py-4"
    >
      {onDrop && (
        <Tip label={t('drag')}>
          <span
            aria-hidden
            onPointerDown={(e) => drag.start(e)}
            className="absolute top-5 -left-5 flex h-6 w-5 cursor-grab touch-none items-center justify-center rounded text-faint opacity-0 transition-opacity duration-150 select-none group-hover/agent:opacity-100 hover:bg-hover active:cursor-grabbing pointer-coarse:hidden"
          >
            <DotsSixVerticalIcon size={16} weight="bold" />
          </span>
        </Tip>
      )}
      <div className="flex items-center gap-3">
        <ActorAvatar kind="agent" id={agent.id} size={32} />
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-sm font-[550]">
            <span className="min-w-0 truncate">{agent.name}</span>
            <SaveMark state={state} />
          </h2>
          <AgentState agent={agent} provider={provider} ready={ready} fixable={admin && !compact} />
        </div>
        {admin ? (
          <>
            <Switch
              label={t('toggle', { name: agent.name })}
              checked={agent.enabled}
              onCheckedChange={(enabled) => void save({ enabled })}
            />
            <Menu
              align="end"
              trigger={
                <IconButton data-menu label={t('menu', { name: agent.name })}>
                  <DotsThreeIcon size={18} weight="bold" />
                </IconButton>
              }
            >
              {onUp && (
                <MenuItem icon={<ArrowUpIcon size={14} weight="bold" />} onSelect={onUp}>
                  {t('moveUp')}
                </MenuItem>
              )}
              {onDown && (
                <MenuItem icon={<ArrowDownIcon size={14} weight="bold" />} onSelect={onDown}>
                  {t('moveDown')}
                </MenuItem>
              )}
              <MenuItem icon={<PencilSimpleIcon size={14} weight="fill" />} onSelect={rename}>
                {t('rename')}
              </MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<TrashIcon size={14} weight="fill" />} onSelect={() => setDeleting(true)}>
                {t('delete')}
              </MenuItem>
            </Menu>
          </>
        ) : (
          <span className="text-sm text-soft">{t(agent.enabled ? 'on' : 'off')}</span>
        )}
      </div>
      <div className={FIELDS}>
        <Labelled label={t('model')}>
          {admin ? (
            <ModelPicker
              label={t('modelOf', { name: agent.name })}
              provider={provider}
              value={agent.model}
              ready={ready}
              onPick={(id) => void pickModel(id)}
            />
          ) : (
            <Value ready={ready}>{names.model(provider, agent.model)}</Value>
          )}
        </Labelled>
        <Labelled label={t('effort')}>
          {admin ? (
            <EffortPicker
              label={t('effortOf', { name: agent.name })}
              provider={provider}
              model={agent.model}
              value={agent.effort}
              ready={ready}
              onPick={(effort) => (setNote(''), void save({ effort }))}
            />
          ) : (
            <Value ready={ready}>{names.effort(provider, agent.model, agent.effort)}</Value>
          )}
        </Labelled>
        <Button
          variant="ghost"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen(!open)}
          className="-ml-2 justify-self-start px-2 font-[400] text-soft @2xl:ml-0 pointer-coarse:h-10"
        >
          {t('details')}
          <CaretDownIcon
            size={12}
            weight="bold"
            className={cn('text-faint transition-transform duration-200 ease-out', open && 'rotate-180')}
          />
        </Button>
      </div>
      <p role="status" className={cn('text-[13px] text-soft @lg:pl-11', note && 'mt-2')}>
        {note}
      </p>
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
              <AgentDetails id={panel} agent={agent} others={others} providers={providers ?? []} admin={admin} />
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
        onConfirm={() =>
          remove.mutate(agent.id, {
            onSuccess: () => toast.ok(t('deleted', { name: agent.name })),
            onSettled: () => setDeleting(false),
          })
        }
      />
    </Reorder.Item>
  );
}

/** Which provider answers for it, and whether it does. */
function AgentState({
  agent,
  provider,
  ready,
  fixable,
}: {
  agent: Agent;
  provider: Provider | undefined;
  ready: boolean;
  fixable: boolean;
}) {
  const t = useT('models.agents');
  if (!ready) return <Skeleton className="my-[3px] h-3.5 w-44" />;
  // The provider answers, yet this agent cannot: its own reason, such as a model that was withdrawn.
  const own = agent.enabled && !agent.available && agent.unavailable && (!provider || provider.state === 'ok');
  const broken = provider && ['signed_out', 'missing', 'unreachable'].includes(provider.state);
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 text-[13px] text-soft">
      {provider && <span className="min-w-0 truncate">{provider.label}</span>}
      {own ? (
        <span className="min-w-0 text-red">{noteText(agent.unavailable!)}</span>
      ) : (
        provider && <StateLine provider={provider} brief />
      )}
      {broken && fixable && (
        <Link href="/settings/models" className={LINK}>
          {t('fix')}
        </Link>
      )}
    </div>
  );
}

function useDuration() {
  const t = useT('models.agents');
  return (s: number) => (s % 60 ? t('seconds', { count: s }) : t('minutes', { count: s / 60 }));
}

function AgentDetails({
  id,
  agent,
  others,
  providers,
  admin,
}: {
  id: string;
  agent: Agent;
  others: Agent[];
  providers: Provider[];
  admin: boolean;
}) {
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
        <SettingRow label={t('timeout')}>
          <p className="text-sm text-soft">{duration(agent.timeoutS)}</p>
        </SettingRow>
        <SettingRow label={t('role')} stack>
          <p className="text-sm whitespace-pre-wrap text-soft">{agent.instructions || t('noRole')}</p>
        </SettingRow>
      </>
    );
  }
  return (
    <>
      <SettingRow label={t('provider')} hint={t('providerHint')} mark={<SaveMark state={via.state} />}>
        <ProviderPicker
          label={t('providerOf', { name: agent.name })}
          providers={providers.filter((p) => p.state !== 'missing' || p === provider)}
          value={provider}
          className="@lg:w-56"
          onPick={(p) => void via.save({ providerId: p.id, model: null, effort: null })}
        />
      </SettingRow>
      <SettingRow label={t('role')} hint={t('roleHint')} mark={<SaveMark state={role.state} />} stack>
        <AutoField
          multiline
          aria-label={t('roleOf', { name: agent.name })}
          placeholder={t('rolePlaceholder')}
          maxLength={ROLE_MAX}
          value={agent.instructions}
          onSave={(instructions) => role.save({ instructions })}
        />
        <Ideas value={agent.instructions} onPick={(instructions) => void role.save({ instructions })} />
      </SettingRow>
      <SettingRow label={t('timeout')} hint={t('timeoutHint')} mark={<SaveMark state={timeout.state} />}>
        <Menu
          align="end"
          trigger={
            <Select
              label={t('timeoutOf', { name: agent.name })}
              value={duration(agent.timeoutS)}
              className="@lg:w-40"
            />
          }
        >
          {times.map((s) => (
            <MenuItem
              key={s}
              checked={s === agent.timeoutS}
              onSelect={() => s !== agent.timeoutS && void timeout.save({ timeoutS: s })}
            >
              {duration(s)}
            </MenuItem>
          ))}
        </Menu>
      </SettingRow>
      <div id={`${id}-name`}>
        <SettingRow label={t('name')} hint={t('nameHint')} mark={<SaveMark state={name.state} />}>
          <AutoField
            required
            aria-label={t('name')}
            maxLength={NAME_MAX}
            autoComplete="off"
            value={agent.name}
            // Two agents with one name cannot be told apart in a mention: the second takes a number.
            onSave={(v) =>
              name.save({
                name: freeName(
                  others.filter((a) => a.id !== agent.id).map((a) => a.name),
                  v,
                ),
              })
            }
            className="@lg:w-56"
          />
        </SettingRow>
      </div>
    </>
  );
}

function ProviderPicker({
  label,
  providers,
  value,
  onPick,
  className,
}: {
  label: string;
  providers: Provider[];
  value: Provider | undefined;
  onPick: (p: Provider) => void;
  className?: string;
}) {
  const originOf = useOrigin();
  return (
    <Menu
      align="end"
      className="w-(--radix-dropdown-menu-trigger-width) min-w-72"
      trigger={
        <Select
          label={label}
          value={value?.label ?? ''}
          icon={value && <VendorMark vendor={value.vendor} size={16} />}
          className={className}
        />
      }
    >
      {providers.map((p) => (
        <MenuItem
          key={p.id}
          icon={<VendorMark vendor={p.vendor} size={16} />}
          checked={p.id === value?.id}
          onSelect={() => p.id !== value?.id && onPick(p)}
        >
          <span className="block truncate">
            {p.label}
            {originOf(p)
              .slice(0, 1)
              .map((x) => (
                <span key={x} className="ml-2 text-[13px] text-soft">
                  {x}
                </span>
              ))}
          </span>
          <StateLine provider={p} />
        </MenuItem>
      ))}
    </Menu>
  );
}

/**
 * Ready-made roles, to start from: each one fills the field, which stays editable. They leave once someone writes their
 * own.
 */
function Ideas({ value, onPick }: { value: string; onPick: (text: string) => void }) {
  const t = useT('models');
  const chosen = value.trim();
  if (chosen && !IDEAS.some((i) => t(`ideas.${i}`) === chosen)) return null;
  return (
    <div role="group" aria-label={t('agents.ideas')} className="mt-2 flex flex-wrap gap-1.5">
      {IDEAS.map((i) => {
        const text = t(`ideas.${i}`);
        const on = text === chosen;
        return (
          <Button
            key={i}
            size="sm"
            aria-pressed={on}
            className={cn(
              'h-auto min-h-7 max-w-full py-1 text-left font-[400] whitespace-normal',
              on && 'bg-blue-wash text-blue-ink shadow-[inset_0_0_0_1px_var(--color-blue)] hover:bg-blue-wash',
            )}
            onClick={() => onPick(on ? '' : text)}
          >
            {text}
          </Button>
        );
      })}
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
  const provider =
    providers.find((p) => p.id === providerId) ?? providers.find((p) => p.state === 'ok') ?? providers[0];
  const incomplete = needsModel(provider) && !model;
  const chosen = model ? (modelOf(provider, model)?.name ?? model) : '';
  // Follows the choices until someone writes a name.
  const usual = provider ? (proposeAgents([{ ...provider, state: 'ok' }])[0]?.name ?? '') : '';
  const name =
    typed ?? freeName(taken, ...(chosen ? [chosen] : [usual, modelOf(provider, null)?.name ?? ''])).slice(0, NAME_MAX);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!provider || incomplete || !name.trim() || create.isPending) return;
    const final = freeName(taken, name.trim());
    try {
      await create.mutateAsync({
        name: final,
        providerId: provider.id,
        model,
        effort,
        instructions: instructions.trim(),
      });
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
          <Button variant="ghost" onClick={onClose}>
            {c('cancel')}
          </Button>
          <Button
            type="submit"
            form={id}
            variant="primary"
            disabled={!provider || incomplete || !name.trim()}
            loading={create.isPending}
          >
            {t('add')}
          </Button>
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
        <div className="grid gap-4 @sm:grid-cols-[minmax(0,1fr)_minmax(0,190px)]">
          <Labelled form label={t('model')} hint={incomplete && t('modelRequired')}>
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
          <Input
            value={name}
            onChange={(e) => setTyped(e.target.value)}
            onBlur={() => !typed?.trim() && setTyped(null)}
            maxLength={NAME_MAX}
            autoComplete="off"
          />
        </Field>
        <div>
          <Field label={t('role')} hint={t('roleOptional')}>
            <Textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder={t('rolePlaceholder')}
              maxLength={ROLE_MAX}
            />
          </Field>
          <Ideas value={instructions} onPick={setInstructions} />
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
