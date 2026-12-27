'use client';

import {
  ArrowDownIcon,
  ArrowUpIcon,
  CaretDownIcon,
  DotsSixVerticalIcon,
  DotsThreeIcon,
  PencilSimpleIcon,
  PlusIcon,
  StarIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { Reorder, useDragControls } from 'motion/react';
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useRowFocus } from '@/components/models/focus';
import { useSettled } from '@/components/problems/parts';
import { LabelPill } from '@/components/problems/pickers';
import { Button, HIT, IconButton } from '@/components/ui/controls';
import { Pill, Skeleton } from '@/components/ui/display';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator, Tip } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import {
  keys,
  useCreatePriority,
  useCreateStatus,
  useDeletePriority,
  useDeleteStatus,
  useLabelData,
  useMe,
  usePatchPriority,
  usePatchStatus,
  useProblems,
} from '@/lib/client/api';
import { STATUS_KINDS } from '@/lib/client/labels';
import { reread } from '@/lib/client/optimistic';
import { cn } from '@/lib/cn';
import { TAG_COLORS } from '@/lib/colors';
import { noteText, useT } from '@/lib/i18n';
import { type Label, LabelIcon, useLabels } from '@/lib/labels';
import { EASE } from '@/lib/motion';
import { isComposing } from '@/lib/platform';
import { Link, showAnchor } from '@/lib/router';
import type { Labels, PriorityPatch, Status, StatusKind, StatusPatch } from '@/lib/types';
import { LookPicker } from './labels-look';
import { heirOf, isOrder, nameToSave, placeOf, rankOf, rowsOf, stageOf, step } from './labels-rules';
import { LoadError, PageHead, ReadOnlyNote, SaveMark, useSave } from './parts';

type Field = 'status' | 'priority';
/** One of either list, as the server stores it. */
type Stored = Omit<Status, 'kind'> & { kind?: StatusKind; default?: boolean };
type Patch = StatusPatch & PriorityPatch;

const NAME_MAX = 40;
const LIST_MAX: Record<Field, number> = { status: 30, priority: 12 };

/** The lists the workspace makes its own: what a problem can be, and how much it presses. */
export function LabelsSettings() {
  const t = useT('settings.labels');
  const me = useMe();
  const labels = useLabelData();
  const qc = useQueryClient();
  const { dataUpdatedAt } = useProblems();
  // How many problems use each one comes with the labels, and no event says that it changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `dataUpdatedAt` says that the problems have changed.
  useEffect(() => reread(qc, keys.labels), [qc, dataUpdatedAt]);
  const ready = !!me.data && !!labels.data;
  // The pickers of a priority lead to the second list.
  useEffect(() => void (ready && showAnchor()), [ready]);
  const admin = me.data?.role === 'admin';
  const error = labels.error ?? me.error;
  return (
    <>
      <PageHead title={t('title')}>{t('lead')}</PageHead>
      {me.data && !admin && <ReadOnlyNote />}
      {me.data && labels.data ? (
        <Lists labels={labels.data} admin={admin} />
      ) : error ? (
        <LoadError
          error={error}
          retry={() => void Promise.all([labels.refetch(), me.refetch()])}
          busy={labels.isFetching || me.isFetching}
        />
      ) : (
        <LabelsSkeleton />
      )}
    </>
  );
}

function Lists({ labels, admin }: { labels: Labels; admin: boolean }) {
  const t = useT('settings.labels');
  return (
    <>
      <Title>{t('statuses')}</Title>
      <LabelList field="status" list={labels.statuses} admin={admin} />
      <div className="h-9" />
      <Title id="priorities">{t('priorities')}</Title>
      <LabelList field="priority" list={labels.priorities} admin={admin} />
    </>
  );
}

const Title = ({ id, children }: { id?: string; children: ReactNode }) => (
  <h2 id={id} className="mb-2 text-base font-semibold">
    {children}
  </h2>
);

const adderOf = (stage: StatusKind | 'priority') => `add-${stage}`;
/** What a stage is for, and the button that adds to it. */
const Head = ({
  stage,
  title,
  hint,
  add,
  onAdd,
}: {
  stage: StatusKind | 'priority';
  title: string;
  hint: string;
  add: string;
  onAdd?: () => void;
}) => (
  <div className="flex min-h-9 items-center gap-2 rounded-md bg-side py-1 pr-1.5 pl-3">
    <div className="min-w-0 flex-1 text-[13px] text-soft @md:flex @md:gap-2">
      <h3 className="shrink-0 font-[550] text-ink">{title}</h3>
      <p>{hint}</p>
    </div>
    {onAdd && (
      <IconButton data-add id={adderOf(stage)} size={24} label={add} side="left" onClick={onAdd}>
        <PlusIcon size={14} weight="bold" />
      </IconButton>
    )}
  </div>
);

function LabelList({ field, list, admin }: { field: Field; list: Stored[]; admin: boolean }) {
  const t = useT('settings.labels');
  const c = useT('common');
  const labels = useLabels();
  const { mutateAsync: patchStatus } = usePatchStatus();
  const { mutateAsync: patchPriority } = usePatchPriority();
  const settled = useSettled();
  /** Rows in the order drawn while one moves, until the saved one is the same. */
  const [drawn, setDrawn] = useState<string[] | null>(null);
  /** The stage a new one is being written in. Priorities have a single list, without a stage. */
  const [adding, setAdding] = useState<StatusKind | 'priority' | null>(null);
  const [target, setTarget] = useState<Stored | null>(null);
  const [asking, setAsking] = useState(false);
  const [said, say] = useState('');
  const box = useRowFocus(list.map((l) => l.id));

  const saved = field === 'status' ? rowsOf(list as Status[]) : list.map((l) => l.id);
  const rows = drawn?.filter((row) => saved.includes(row)) ?? saved;
  const show = (id: string): Label => labels[field](id);
  const patch = (id: string, v: Patch) =>
    field === 'status' ? patchStatus({ id, ...v }) : patchPriority({ id, ...v });

  const place = (id: string, order: string[]) => {
    const done = () => setDrawn((now) => (now === order ? null : now));
    // At once, for the next press of an arrow to start from there.
    setDrawn(order);
    if (order.join() === saved.join()) return done();
    const { kind, position } = placeOf(order, id);
    const { name } = show(id);
    say(
      kind
        ? t('movedIn', { name, stage: c(`status.${kind}`), ...rankOf(order, id) })
        : t('moved', { name, ...rankOf(order, id) }),
    );
    // A refusal, such as the last open status, is said by a toast, and the row goes back.
    void patch(id, { ...(kind && { kind }), position }).then(done, done);
  };

  const add = (stage: StatusKind | 'priority') => () =>
    list.length < LIST_MAX[field]
      ? setAdding(stage)
      : toast.error(
          noteText({
            code: field === 'status' ? 'too_many_statuses' : 'too_many_priorities',
            params: { max: String(LIST_MAX[field]) },
          }),
        );
  const newRow = (stage: StatusKind | 'priority') =>
    adding === stage && (
      <NewRow
        key="new"
        stage={stage}
        color={TAG_COLORS.find((color) => list.every((l) => l.color !== color)) ?? 'gray'}
        onClose={() => {
          setAdding(null);
          setTimeout(() => document.getElementById(adderOf(stage))?.focus({ preventScroll: true }));
        }}
      />
    );

  return (
    <div ref={box}>
      {field === 'priority' && (
        <Head
          stage="priority"
          title={t('order')}
          hint={t('orderHint')}
          add={t('addPriority')}
          onAdd={admin ? add('priority') : undefined}
        />
      )}
      <Reorder.Group axis="y" values={rows} onReorder={(next) => isOrder(next) && setDrawn(next)}>
        {rows.map((id, i) => {
          const kind = stageOf(id);
          const last = i === rows.length - 1 || !!stageOf(rows[i + 1]!);
          const stage = field === 'status' ? placeOf(rows, id).kind : 'priority';
          const stored = list.find((l) => l.id === id);
          const move = (by: 1 | -1) => {
            const order = admin && step(rows, id, by);
            return order ? () => place(id, order) : undefined;
          };
          return (
            <Fragment key={id}>
              {kind ? (
                <Reorder.Item
                  value={id}
                  drag={false}
                  tabIndex={undefined}
                  layout="position"
                  transition={{ duration: 0.2, ease: EASE }}
                  className={cn(i > 0 && 'pt-2')}
                >
                  <Head
                    stage={kind}
                    title={c(`status.${kind}`)}
                    // The other two always have one, except while it is being dragged.
                    hint={t(last && kind !== 'open' && kind !== 'decided' ? 'none' : `stages.${kind}`)}
                    add={t('addTo', { stage: c(`status.${kind}`) })}
                    onAdd={admin ? add(kind) : undefined}
                  />
                </Reorder.Item>
              ) : (
                stored && (
                  <LabelRow
                    field={field}
                    stored={stored}
                    label={show(id)}
                    admin={admin}
                    fresh={settled.current}
                    save={(v) => patch(id, v)}
                    onDrop={() => drawn && place(id, drawn)}
                    onUp={move(-1)}
                    onDown={move(1)}
                    onDelete={() => {
                      setTarget(stored);
                      setAsking(true);
                    }}
                  />
                )
              )}
              {last && stage && newRow(kind ?? stage)}
            </Fragment>
          );
        })}
      </Reorder.Group>
      <p role="status" className="sr-only">
        {said}
      </p>
      {target && (
        <DeleteDialog
          key={target.id}
          field={field}
          stored={target}
          list={list}
          open={asking}
          onOpenChange={setAsking}
          onAdd={add(target.kind ?? 'priority')}
        />
      )}
    </div>
  );
}

const menuOf = (id: string) => `menu-${id}`;
const ROW = 'flex min-h-10 items-center gap-2 pr-1.5 pl-3 pointer-coarse:min-h-12 pointer-coarse:pl-0';

function LabelRow({
  field,
  stored,
  label,
  admin,
  fresh,
  save,
  onDrop,
  onUp,
  onDown,
  onDelete,
}: {
  field: Field;
  stored: Stored;
  label: Label;
  admin: boolean;
  /** Arrived after the page. */
  fresh: boolean;
  save: (v: Patch) => Promise<unknown>;
  onDrop: () => void;
  onUp?: () => void;
  onDown?: () => void;
  onDelete: () => void;
}) {
  const t = useT('settings.labels');
  const drag = useDragControls();
  const [held, setHeld] = useState(false);
  const [editing, setEditing] = useState(false);
  const { state, run } = useSave();
  const round = field === 'status';

  const onKeyDown = (e: KeyboardEvent) => {
    const go = { ArrowUp: onUp, ArrowDown: onDown }[e.key];
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    go?.();
  };

  return (
    <Reorder.Item
      value={stored.id}
      layout="position"
      tabIndex={undefined}
      dragListener={false}
      dragControls={drag}
      onDragStart={() => setHeld(true)}
      onDragEnd={() => {
        setHeld(false);
        onDrop();
      }}
      initial={fresh ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2, ease: EASE }}
      className={cn(
        'group/row relative bg-paper',
        ROW,
        !admin && 'pointer-coarse:pl-3',
        held && 'rounded-md shadow-pop',
      )}
    >
      {admin && (
        <Tip label={t('drag')} side="left">
          <button
            type="button"
            aria-label={t('move', { name: label.name })}
            onPointerDown={(e) => drag.start(e)}
            onKeyDown={onKeyDown}
            className="absolute -left-4 flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-faint opacity-0 transition-opacity duration-150 select-none group-hover/row:opacity-100 hover:bg-hover focus-visible:opacity-100 active:cursor-grabbing pointer-coarse:static pointer-coarse:h-12 pointer-coarse:w-7 pointer-coarse:opacity-100"
          >
            <DotsSixVerticalIcon size={16} weight="bold" />
          </button>
        </Tip>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Name
          stored={stored}
          label={label}
          round={round}
          admin={admin}
          editing={editing}
          setEditing={setEditing}
          save={(name) => run(() => save({ name }))}
        />
        {stored.default && <span className="shrink-0 text-[13px] text-soft">{t('default')}</span>}
        <span className="max-@md:hidden">
          <SaveMark state={state} />
        </span>
      </div>
      <Count field={field} stored={stored} />
      {admin && (
        <div className="flex shrink-0 items-center">
          <LookPicker
            label={t('look', { name: label.name })}
            value={label}
            onChange={(look) => void run(() => save(look))}
          />
          <Menu
            align="end"
            trigger={
              <IconButton data-menu id={menuOf(stored.id)} label={t('menu', { name: label.name })}>
                <DotsThreeIcon size={18} weight="bold" />
              </IconButton>
            }
          >
            <MenuItem icon={<PencilSimpleIcon size={14} weight="fill" />} onSelect={() => setEditing(true)}>
              {t('rename')}
            </MenuItem>
            {field === 'priority' && !stored.default && (
              <MenuItem
                icon={<StarIcon size={14} weight="fill" />}
                onSelect={() => void run(() => save({ default: true }))}
              >
                {t('makeDefault')}
              </MenuItem>
            )}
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
            <MenuSeparator />
            <MenuItem danger icon={<TrashIcon size={14} weight="fill" />} onSelect={onDelete}>
              {t('delete')}
            </MenuItem>
          </Menu>
        </div>
      )}
    </Reorder.Item>
  );
}

/** The pill itself: a click on it writes in it. Enter or a click elsewhere saves, Escape gives up. */
function Name({
  stored,
  label,
  round,
  admin,
  editing,
  setEditing,
  save,
}: {
  stored: Stored;
  label: Label;
  round: boolean;
  admin: boolean;
  editing: boolean;
  setEditing: (on: boolean) => void;
  save: (name: string | null) => Promise<boolean>;
}) {
  const t = useT('settings.labels');
  const c = useT('common');
  const button = useRef<HTMLButtonElement>(null);
  /** What was typed and refused, to correct it. */
  const [refused, setRefused] = useState<string | null>(null);
  // Only what came with Agora has a name in every language.
  const key = `${round ? 'status' : 'priority'}.${stored.id}` as 'status.open';
  const builtIn = c.has(key) ? c(key) : null;

  const close = async (typed: string | null, back: boolean) => {
    setEditing(false);
    setRefused(null);
    if (back) setTimeout(() => button.current?.focus({ preventScroll: true }));
    const name = typed === null ? undefined : nameToSave(typed, stored.name, builtIn);
    if (name === undefined || (await save(name))) return;
    setRefused(typed);
    setEditing(true);
  };

  if (editing)
    return (
      <PillField
        label={t('nameOf', { name: label.name })}
        look={label}
        round={round}
        initial={refused ?? label.name}
        placeholder={builtIn ?? label.name}
        invalid={refused !== null}
        onEnd={(typed, by) => void close(typed, by !== 'blur')}
      />
    );
  if (!admin) return <LabelPill label={label} round={round} />;
  return (
    <button
      ref={button}
      type="button"
      aria-label={t('renameNamed', { name: label.name })}
      onClick={() => setEditing(true)}
      className={cn(
        HIT,
        'flex max-w-full min-w-0 cursor-text transition-shadow duration-100 hover:shadow-[0_0_0_2px_var(--color-active)]',
        round ? 'rounded-full' : 'rounded',
      )}
    >
      <LabelPill label={label} round={round} />
    </button>
  );
}

/** A pill to write in, as wide as its text. */
function PillField({
  label,
  look,
  round,
  initial = '',
  placeholder,
  invalid,
  onChange,
  onEnd,
}: {
  label: string;
  look: Pick<Label, 'color' | 'icon'>;
  round: boolean;
  initial?: string;
  placeholder: string;
  invalid: boolean;
  onChange?: (typed: string) => void;
  /** `null`: given up. */
  onEnd: (typed: string | null, by: 'key' | 'blur') => void;
}) {
  const [typed, setTyped] = useState(initial);
  const ended = useRef(false);
  const end = (value: string | null, by: 'key' | 'blur') => {
    if (ended.current && by === 'blur') return;
    ended.current = by === 'key';
    onEnd(value, by);
  };
  return (
    <Pill
      color={look.color}
      round={round}
      icon={look.icon && <LabelIcon icon={look.icon} />}
      className={cn(
        'shrink shadow-[0_0_0_2px_var(--color-blue)] pointer-coarse:h-8',
        invalid && 'shadow-[0_0_0_2px_var(--color-red)]',
      )}
    >
      <span className="relative block h-4 min-w-6 pr-0.5 leading-4 pointer-coarse:h-6 pointer-coarse:text-base pointer-coarse:leading-6">
        <span aria-hidden className="invisible whitespace-pre">
          {typed || placeholder}
        </span>
        <input
          autoFocus
          aria-label={label}
          aria-invalid={invalid || undefined}
          autoComplete="off"
          maxLength={NAME_MAX}
          placeholder={placeholder}
          value={typed}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            setTyped(e.target.value);
            onChange?.(e.target.value);
          }}
          onBlur={() => end(typed, 'blur')}
          onKeyDown={(e) => {
            if (isComposing(e)) return;
            if (e.key === 'Enter') end(typed, 'key');
            if (e.key === 'Escape') end(null, 'key');
          }}
          className="absolute inset-0 w-full bg-transparent outline-none placeholder:text-current"
        />
      </span>
    </Pill>
  );
}

/** Problems that use it, with the way to see them. Archived ones are in no list: they are only counted. */
function Count({ field, stored }: { field: Field; stored: Stored }) {
  const t = useT('settings.labels');
  const { data = [] } = useProblems();
  const count = data.filter((p) => p[field] === stored.id).length;
  if (!count)
    return (
      stored.count > 0 && (
        <span className="shrink-0 text-[13px] text-soft">{t('archived', { count: stored.count })}</span>
      )
    );
  return (
    <Link
      href={`/?${field}=${encodeURIComponent(stored.id)}`}
      className={cn(HIT, 'shrink-0 rounded text-[13px] text-soft tabular-nums hover:text-ink hover:underline')}
    >
      {t('problems', { count })}
    </Link>
  );
}

function NewRow({
  stage,
  color,
  onClose,
}: {
  stage: StatusKind | 'priority';
  color: Label['color'];
  onClose: () => void;
}) {
  const t = useT('settings.labels');
  const c = useT('common');
  const status = useCreateStatus();
  const priority = useCreatePriority();
  const round = stage !== 'priority';
  const [name, setName] = useState('');
  const [look, setLook] = useState({ color, icon: round ? 'dot' : '' });
  const [refused, setRefused] = useState<string | null>(null);
  const busy = status.isPending || priority.isPending;
  const add = () => {
    if (!name.trim() || busy) return;
    const done = { onSuccess: onClose, onError: () => setRefused(name) };
    if (stage === 'priority') priority.mutate({ name, ...look }, done);
    else status.mutate({ name, kind: stage, ...look }, done);
  };
  return (
    <li className={cn(ROW, 'animate-fade flex-wrap justify-end py-1.5 pointer-coarse:pl-3')}>
      <div className="flex min-w-0 flex-1 basis-full @md:basis-0">
        <PillField
          label={t(round ? 'statusName' : 'priorityName')}
          look={look}
          round={round}
          placeholder={t(round ? 'statusName' : 'priorityName')}
          invalid={refused !== null && refused === name}
          onChange={setName}
          onEnd={(typed, by) => (typed === null ? onClose() : by === 'key' && add())}
        />
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <LookPicker label={t('lookNew')} value={look} onChange={(next) => setLook((l) => ({ ...l, ...next }))} />
        <Button size="sm" variant="ghost" onClick={onClose}>
          {c('cancel')}
        </Button>
        <Button size="sm" variant="primary" disabled={!name.trim()} loading={busy} onClick={add}>
          {t(round ? 'addStatus' : 'addPriority')}
        </Button>
      </div>
    </li>
  );
}

/** Asks what takes its place, when something needs it. The last one of its kind can only be explained. */
function DeleteDialog({
  field,
  stored,
  list,
  open,
  onOpenChange,
  onAdd,
}: {
  field: Field;
  stored: Stored;
  list: Stored[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdd: () => void;
}) {
  const t = useT('settings.labels');
  const labels = useLabels();
  const status = useDeleteStatus();
  const priority = useDeletePriority();
  const { data = [] } = useProblems();
  // Kept while the window closes: by then the row is gone from the list.
  const [{ name }] = useState(() => labels[field](stored.id));
  const [chosen, setChosen] = useState<string | null>(null);
  const others = list.filter((l) => l.id !== stored.id);
  // The window holds the focus until it closes: what comes next waits for that.
  const next = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (open) return;
    next.current?.();
    next.current = null;
  }, [open]);
  const closeThen = (then: () => void) => {
    next.current = then;
    onOpenChange(false);
  };
  const heir = others.find((l) => l.id === chosen) ?? heirOf(list, stored.id);
  const found = list.find((l) => l.id === stored.id);
  // Someone else may have deleted it meanwhile: nothing is left to ask.
  const shown = open && !!found;
  const now = found ?? stored;
  const { kind, count } = now;
  const needed = count > 0 || now.default;

  const last =
    field === 'priority'
      ? !others.length && 'last_priority'
      : (kind === 'open' || kind === 'decided') &&
        !others.some((l) => l.kind === kind) &&
        (`last_${kind}_status` as const);
  if (last)
    return (
      <ConfirmDialog
        open={shown}
        onOpenChange={onOpenChange}
        title={t('lastTitle', { name })}
        description={noteText({ code: last, params: {} })}
        action={t(field === 'status' ? 'addStatus' : 'addPriority')}
        danger={false}
        onConfirm={() => closeThen(onAdd)}
      />
    );

  const remove = field === 'status' ? status : priority;
  const archived = count > data.filter((p) => p[field] === stored.id).length;
  return (
    <ConfirmDialog
      open={shown}
      onOpenChange={onOpenChange}
      title={t('deleteTitle', { name })}
      description={
        <>
          {count > 0 ? t(archived ? 'usedArchived' : 'used', { count }) : t('unused')}
          {now.default && <span className="block">{t('usedDefault')}</span>}
        </>
      }
      action={t('delete')}
      loading={remove.isPending}
      onConfirm={() =>
        remove.mutate(
          { id: stored.id, moveTo: needed ? heir?.id : undefined },
          {
            onSuccess: () => {
              // Its own button leaves with the row.
              closeThen(() => heir && document.getElementById(menuOf(heir.id))?.focus({ preventScroll: true }));
              toast.ok(t('deleted', { name, field }));
            },
          },
        )
      }
    >
      {needed && heir && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-[550]">{t('replaceWith')}</span>
          <Menu
            align="end"
            trigger={
              <Button
                aria-label={t('replaceWithNamed', { name: labels[field](heir.id).name })}
                className="max-w-full px-2"
              >
                <LabelPill label={labels[field](heir.id)} round={field === 'status'} />
                <CaretDownIcon size={12} weight="bold" className="text-icon" />
              </Button>
            }
          >
            {others.map((l) => (
              <MenuItem key={l.id} checked={l.id === heir.id} onSelect={() => setChosen(l.id)}>
                <LabelPill label={labels[field](l.id)} round={field === 'status'} />
              </MenuItem>
            ))}
          </Menu>
        </div>
      )}
    </ConfirmDialog>
  );
}

/** Five stages of one status, then four priorities: what a workspace starts with. */
function LabelsSkeleton() {
  const rows = (widths: string[]) =>
    widths.map((width) => (
      <div key={width} className={ROW}>
        <Skeleton className={cn('h-5', width)} />
        <Skeleton className="ml-auto h-3.5 w-16" />
      </div>
    ));
  return (
    <div aria-busy>
      <Skeleton className="mb-2 h-6 w-24" />
      {STATUS_KINDS.map((kind, i) => (
        <div key={kind} className={cn(i > 0 && 'pt-2')}>
          <div className="h-9 rounded-md bg-side" />
          {rows([['w-16', 'w-24', 'w-24', 'w-20', 'w-20'][i]!])}
        </div>
      ))}
      <Skeleton className="mt-9 mb-2 h-6 w-24" />
      <div className="h-9 rounded-md bg-side" />
      {rows(['w-16', 'w-12', 'w-[72px]', 'w-11'])}
    </div>
  );
}
