'use client';

import { FileTextIcon, PencilSimpleIcon, XIcon } from '@phosphor-icons/react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useId, useMemo, useState } from 'react';
import { useFormatter, useLocale } from 'use-intl';
import { useShown } from '@/components/ui/active-option';
import { Button } from '@/components/ui/controls';
import { ActorAvatar, Pill, Skeleton } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator, Popover } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDirectory, useMe, useProblems } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { tagColor } from '@/lib/colors';
import { fold } from '@/lib/fold';
import { useT } from '@/lib/i18n';
import { type Label, LabelIcon, useLabels } from '@/lib/labels';
import { emojiSpacing, isComposing } from '@/lib/platform';
import { navigate } from '@/lib/router';
import { Combo } from './combo';
import { type EmojiGroup, useEmojis } from './emojis';

/* ---------- Values ---------- */

/** The look of a status (`round`) or of a priority, everywhere, the settings included. Without a name yet: its shape. */
export const LabelPill = ({ label, round }: { label: Label; round?: boolean }) =>
  label.name ? (
    <Pill round={round} icon={label.icon && <LabelIcon icon={label.icon} />} color={label.color}>
      {label.name}
    </Pill>
  ) : (
    <Skeleton className={cn('h-5 w-16', round && 'rounded-full')} />
  );
export const StatusPill = ({ value }: { value: string }) => <LabelPill round label={useLabels().status(value)} />;
export const PriorityPill = ({ value }: { value: string }) => <LabelPill label={useLabels().priority(value)} />;
export const TagPill = ({ value, className }: { value: string; className?: string }) => (
  <Pill color={tagColor(value)} className={className}>
    {value}
  </Pill>
);

/** Tags on one line: the first two, shortened if needed, then the number of others. */
export const TagList = ({ tags }: { tags: string[] }) => (
  <>
    {tags.slice(0, 2).map((t) => (
      <TagPill key={t} value={t} className="min-w-0 shrink" />
    ))}
    {tags.length > 2 && <span className="shrink-0 pl-0.5 text-xs text-soft">+{tags.length - 2}</span>}
  </>
);

export function Owner({ id, size = 18 }: { id: string | null; size?: number }) {
  const { name } = useDirectory();
  const t = useT('common');
  if (!id) return <span className="text-faint">{t('nobody')}</span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ActorAvatar kind="user" id={id} size={size} />
      <span className="truncate">{name(id)}</span>
    </span>
  );
}

/** Emoji of the page, or a document icon when it has none. */
export const ProblemIcon = ({ icon, size = 16 }: { icon: string; size?: number }) => (
  <span
    aria-hidden
    style={{ width: size * 1.2, height: size * 1.2, fontSize: size, letterSpacing: emojiSpacing(size) }}
    className="inline-flex shrink-0 items-center justify-center leading-none"
  >
    {icon || <FileTextIcon size={Math.round(size * 0.55) * 2} weight="fill" className="text-icon" />}
  </span>
);

/** "Status: Open", in the reader's punctuation. Names a value for screen readers. */
export function useProperty() {
  const t = useT('problems');
  const format = useFormatter();
  return (column: 'status' | 'priority' | 'owner' | 'tags', value: string | string[]) =>
    t('property', {
      name: t(`columns.${column}`),
      value: typeof value === 'string' ? value : value.length ? format.list(value, { type: 'unit' }) : t('tags.none'),
    });
}

/** Clickable value, like a Notion property: flat fill on hover, stays marked while its menu is open. */
export const ValueButton = ({ className, ...p }: ComponentProps<'button'>) => (
  <button
    type="button"
    className={cn(
      'inline-flex min-h-7 max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-left text-sm transition-colors duration-100 hover:bg-hover active:bg-active data-[state=open]:bg-hover pointer-coarse:min-h-10',
      className,
    )}
    {...p}
  />
);

/* ---------- Status, priority ---------- */

/** Bottom of both pickers: the way to the list itself, for those who can change it. */
function EditList({ list }: { list: 'statuses' | 'priorities' }) {
  const t = useT('problems');
  if (useMe().data?.role !== 'admin') return null;
  return (
    <>
      <MenuSeparator />
      <MenuItem
        icon={<PencilSimpleIcon size={16} weight="fill" />}
        onSelect={() => navigate(`/settings/labels${list === 'priorities' ? '#priorities' : ''}`)}
      >
        {t(`edit.${list}`)}
      </MenuItem>
    </>
  );
}

export function StatusPicker({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  children?: ReactNode;
}) {
  const property = useProperty();
  const labels = useLabels();
  return (
    <Menu
      trigger={
        children ?? (
          <ValueButton aria-label={property('status', labels.status(value).name)}>
            <StatusPill value={value} />
          </ValueButton>
        )
      }
    >
      {labels.statuses.map((s) => (
        <MenuItem key={s.id} checked={s.id === value} onSelect={() => s.id !== value && onChange(s.id)}>
          <LabelPill round label={s} />
        </MenuItem>
      ))}
      <EditList list="statuses" />
    </Menu>
  );
}

export function PriorityPicker({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  children?: ReactNode;
}) {
  const property = useProperty();
  const labels = useLabels();
  return (
    <Menu
      trigger={
        children ?? (
          <ValueButton aria-label={property('priority', labels.priority(value).name)}>
            <PriorityPill value={value} />
          </ValueButton>
        )
      }
    >
      {labels.priorities.map((p) => (
        <MenuItem key={p.id} checked={p.id === value} onSelect={() => p.id !== value && onChange(p.id)}>
          <LabelPill label={p} />
        </MenuItem>
      ))}
      <EditList list="priorities" />
    </Menu>
  );
}

/* ---------- Owner ---------- */

export function OwnerPicker({
  value,
  onChange,
  children,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { users, name } = useDirectory();
  const t = useT('problems');
  const nobody = useT('common')('nobody');
  const property = useProperty();
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      className="w-60"
      trigger={
        children ?? (
          <ValueButton aria-label={property('owner', value ? name(value) : nobody)}>
            <Owner id={value} />
          </ValueButton>
        )
      }
    >
      <Combo
        placeholder={t('owner.search')}
        options={[
          ...users
            .filter((u) => u.status === 'active' || u.id === value)
            .map((u) => ({
              id: u.id,
              label: u.name || u.email || name(u.id),
              node: <Owner id={u.id} />,
              checked: u.id === value,
            })),
          { id: '', label: nobody, node: <Owner id={null} />, checked: !value },
        ]}
        onPick={(id) => {
          setOpen(false);
          if ((id || null) !== value) onChange(id || null);
        }}
      />
    </Popover>
  );
}

/* ---------- Tags ---------- */

const MAX_TAGS = 12;

/** Tags already used across all problems, in alphabetical order. */
export function useAllTags() {
  const { data } = useProblems();
  const locale = useLocale();
  return useMemo(
    () => [...new Set((data ?? []).flatMap((p) => p.tags))].sort((a, b) => a.localeCompare(b, locale)),
    [data, locale],
  );
}

function TagsCombo({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const t = useT('problems');
  const known = useAllTags();
  const all = [...known, ...value.filter((x) => !known.includes(x))];
  const add = (tag: string) =>
    value.length < MAX_TAGS ? onChange([...value, tag]) : toast.error(t('tags.max', { max: MAX_TAGS }));
  return (
    <Combo
      placeholder={t('tags.search')}
      options={all.map((tag) => ({ id: tag, label: tag, node: <TagPill value={tag} />, checked: value.includes(tag) }))}
      onPick={(tag) => (value.includes(tag) ? onChange(value.filter((x) => x !== tag)) : add(tag))}
      onCreate={add}
      onBackspace={() => value.length && onChange(value.slice(0, -1))}
      before={value.map((tag) => (
        <span key={tag} className="flex max-w-full items-center">
          <TagPill value={tag} />
          {/* Out of the tab order: the field keeps focus, Backspace removes the last one from the keyboard. */}
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('tags.remove', { tag })}
            onClick={() => onChange(value.filter((x) => x !== tag))}
            className="inline-flex size-5 shrink-0 items-center justify-center rounded text-soft hover:bg-hover hover:text-ink pointer-coarse:size-8"
          >
            <XIcon size={12} weight="bold" />
          </button>
        </span>
      ))}
    />
  );
}

/** Stays open after a choice: each one is saved at once. */
export function TagsPicker({
  value,
  onChange,
  children,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  children?: ReactNode;
}) {
  const t = useT('problems');
  const property = useProperty();
  return (
    <Popover
      className="w-64"
      trigger={
        children ?? (
          <ValueButton aria-label={property('tags', value)} className="flex-wrap py-1">
            {value.length ? (
              value.map((x) => <TagPill key={x} value={x} />)
            ) : (
              <span className="text-faint">{t('tags.none')}</span>
            )}
          </ValueButton>
        )
      }
    >
      <TagsCombo value={value} onChange={onChange} />
    </Popover>
  );
}

/* ---------- Icon ---------- */

const COLS = 8;

/** Searchable emoji grid, to put in a 312 px `Popover`. Focus stays in the field, arrows move the selection. */
export function EmojiGrid({
  value = '',
  onPick,
  groups: all,
  label,
}: {
  value?: string;
  onPick: (v: string) => void;
  groups: EmojiGroup[];
  label: string;
}) {
  const t = useT('problems');
  const id = useId();
  const [q, setQ] = useState('');
  const [[row, col], setAt] = useState([0, 0]);

  const words = fold(q).split(/\s+/).filter(Boolean);
  const groups = all
    .filter((g) => !g.shortcut || !words.length)
    .map((g) => ({
      group: g.group,
      items: g.items.filter((e) => words.every((w) => fold(`${g.group} ${e.words}`).includes(w))),
    }))
    .filter((g) => g.items.length);
  // A row never mixes two groups: arrows follow what people see.
  const rows = groups.flatMap((g) =>
    Array.from({ length: Math.ceil(g.items.length / COLS) }, (_, i) => ({
      group: i ? '' : g.group,
      items: g.items.slice(i * COLS, (i + 1) * COLS),
    })),
  );
  const cells = rows[row]?.items ?? [];
  const c = Math.min(col, Math.max(0, cells.length - 1));

  useShown(`${id}-${row}-${c}`);

  const onKeyDown = (e: KeyboardEvent) => {
    if (isComposing(e) || !rows.length) return;
    const last = cells.length - 1;
    const to = {
      ArrowDown: [Math.min(row + 1, rows.length - 1), c],
      ArrowUp: [Math.max(row - 1, 0), c],
      ArrowRight: c < last ? [row, c + 1] : row < rows.length - 1 ? [row + 1, 0] : [row, c],
      ArrowLeft: c ? [row, c - 1] : row ? [row - 1, COLS - 1] : [row, c],
    }[e.key];
    if (to) {
      e.preventDefault();
      setAt(to as [number, number]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (cells[c]) onPick(cells[c].char);
    }
  };

  return (
    <div className="flex max-h-[calc(var(--radix-popover-content-available-height)-8px)] flex-col">
      <div className="-mx-1 -mt-1 flex items-center gap-2 rounded-t-lg border-b border-line bg-side py-1.5 pr-1.5 pl-2.5">
        <input
          role="combobox"
          aria-expanded
          aria-controls={id}
          aria-activedescendant={rows.length ? `${id}-${row}-${c}` : undefined}
          aria-label={label}
          placeholder={label}
          value={q}
          onChange={(e) => (setQ(e.target.value), setAt([0, 0]))}
          onKeyDown={onKeyDown}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm placeholder:text-faint pointer-coarse:h-9 pointer-coarse:text-base"
        />
        {value && (
          <Button size="sm" variant="ghost" onClick={() => onPick('')}>
            {t('icon.remove')}
          </Button>
        )}
      </div>
      <div id={id} role="grid" aria-label={label} className="h-64 min-h-0 overflow-y-auto pb-1">
        {rows.map((r, i) => (
          <div key={i} role="presentation">
            {r.group && <p className="px-1.5 pt-2.5 pb-1 text-xs font-[550] text-faint">{r.group}</p>}
            <div role="row" className="grid grid-cols-8">
              {r.items.map((e, j) => (
                <div
                  key={e.char}
                  id={`${id}-${i}-${j}`}
                  role="gridcell"
                  aria-label={e.words}
                  aria-selected={i === row && j === c}
                  title={e.name}
                  onMouseMove={() => (i !== row || j !== c) && setAt([i, j])}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => onPick(e.char)}
                  className={cn(
                    'flex h-9 cursor-pointer items-center justify-center rounded-md text-[22px] leading-none select-none aria-selected:bg-hover pointer-coarse:h-10',
                    e.char === value && 'bg-blue-wash aria-selected:bg-blue-wash',
                  )}
                >
                  {e.char}
                </div>
              ))}
            </div>
          </div>
        ))}
        {!rows.length && <p className="px-2 py-3 text-sm text-soft">{t('combo.noResult')}</p>}
      </div>
    </div>
  );
}

export function IconPicker({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={children} className="w-[312px]">
      <IconGrid
        value={value}
        onPick={(v) => {
          setOpen(false);
          if (v !== value) onChange(v);
        }}
      />
    </Popover>
  );
}

/** Apart from the picker: a table has one per row, and only the open one needs the emojis. */
const IconGrid = (p: { value: string; onPick: (v: string) => void }) => (
  <EmojiGrid groups={useEmojis()} label={useT('problems')('icon.search')} {...p} />
);
