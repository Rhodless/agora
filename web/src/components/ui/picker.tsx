'use client';

import { CaretDownIcon, CheckIcon, MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react';
import { Popover } from 'radix-ui';
import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { fold } from '@/lib/fold';
import { useT } from '@/lib/i18n';
import { useActiveOption } from './active-option';
import { FIELD, HIT } from './controls';

export interface Choices {
  /** Above its options. */
  title?: string;
  options: { value: string; label: string; detail?: string; icon?: ReactNode }[];
}

/** From this many options, there is a field to search them. */
const MANY = 9;

/**
 * A button that opens a list, one of them taken. `quiet`: no frame until the pointer is on it. `custom`: a value that is
 * not in the list can be typed, and this is what its line says.
 */
export function Picker({
  label,
  value,
  empty,
  groups,
  onPick,
  quiet,
  custom,
  open: asked,
  onOpenChange,
  className,
  ...control
}: {
  label: string;
  value: string | null;
  /** On the button when nothing of the list is taken. */
  empty?: string;
  groups: Choices[];
  onPick: (value: string) => void;
  quiet?: boolean;
  custom?: (typed: string) => string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  id?: string;
}) {
  const t = useT('common');
  const id = useId();
  const [own, setOwn] = useState(false);
  const open = asked ?? own;
  const [query, setQuery] = useState('');
  const [box, setBox] = useState<HTMLElement | null>(null);
  const list = useRef<HTMLDivElement>(null);

  const every = groups.flatMap((g) => g.options);
  const taken = every.find((o) => o.value === value);
  const searched = !!custom || every.length >= MANY;
  const words = fold(query.trim());
  const found = groups
    .map((g) => ({ ...g, options: g.options.filter((o) => fold(`${o.label} ${o.value}`).includes(words)) }))
    .filter((g) => g.options.length);
  const typed = query.trim();
  const extra =
    custom && typed && !every.some((o) => o.value === typed) ? [{ value: typed, label: custom(typed) }] : [];
  const rows = [...found.flatMap((g) => g.options), ...extra];

  const [at, setAt] = useState(0);
  const active = Math.min(at, rows.length - 1);
  useActiveOption(box ?? undefined, id, open && active >= 0 ? `${id}-${active}` : null);

  const change = (next: boolean) => {
    if (next) setQuery(''), setAt(Math.max(0, every.indexOf(taken!)));
    setOwn(next);
    onOpenChange?.(next);
  };
  const pick = (next: string) => {
    change(false);
    if (next !== value) onPick(next);
  };
  const keys = (e: KeyboardEvent) => {
    const row = rows[active];
    const step = { ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (e.nativeEvent.isComposing) return;
    if (step !== undefined && rows.length) setAt((step + rows.length) % rows.length);
    else if (e.key === 'Enter' && row) pick(row.value);
    else if (!searched && e.key.length === 1) {
      // Without a field, a letter goes to the next option that begins with it.
      const next = [...rows.keys()].map((i) => (active + 1 + i) % rows.length);
      setAt(next.find((i) => fold(rows[i]!.label).startsWith(fold(e.key))) ?? active);
    } else return;
    e.preventDefault();
  };

  let n = 0;
  const line = (o: Choices['options'][number], icon?: ReactNode) => {
    const i = n++;
    return (
      // biome-ignore lint/a11y/useFocusableInteractive: the focus stays on the field or on the list, which hears the keys.
      // biome-ignore lint/a11y/useKeyWithClickEvents: the same.
      <div
        key={o.value}
        id={`${id}-${i}`}
        role="option"
        aria-selected={o.value === value}
        onPointerMove={() => i !== active && setAt(i)}
        onClick={() => pick(o.value)}
        className={cn(
          'flex min-h-[30px] cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm select-none pointer-coarse:min-h-10',
          i === active && 'bg-hover',
        )}
      >
        {o.icon ?? icon}
        <span className="min-w-0 flex-1 wrap-anywhere">
          {o.label}
          {o.detail && <span className="ml-2 text-[13px] text-soft">{o.detail}</span>}
        </span>
        {o.value === value && <CheckIcon size={14} weight="bold" className="shrink-0" />}
      </div>
    );
  };

  return (
    // `modal`: the list scrolls too when it is opened from a window.
    <Popover.Root modal open={open} onOpenChange={change}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`${label} : ${taken?.label ?? empty ?? ''}`}
          className={cn(
            HIT,
            'inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-md px-2.5 text-left text-sm transition-colors duration-100',
            quiet ? 'hover:bg-hover aria-expanded:bg-hover' : cn(FIELD, 'justify-between hover:bg-side'),
            className,
          )}
          {...control}
        >
          {taken?.icon}
          <span className={cn('min-w-0 truncate', !quiet && 'flex-1', !taken && 'text-soft')}>
            {taken?.label ?? empty}
          </span>
          <CaretDownIcon size={12} weight="bold" aria-hidden className="shrink-0 text-icon" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          collisionPadding={10}
          onKeyDown={keys}
          onOpenAutoFocus={(e) => {
            if (searched) return;
            e.preventDefault();
            list.current?.focus();
          }}
          className="z-[60] flex max-h-[min(360px,var(--radix-popover-content-available-height))] w-max max-w-[min(360px,calc(100vw-20px))] min-w-[max(200px,var(--radix-popover-trigger-width))] origin-(--radix-popover-content-transform-origin) flex-col rounded-lg bg-paper shadow-pop outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop"
        >
          {searched && (
            <div className="flex shrink-0 items-center gap-2 border-b border-line px-3">
              <MagnifyingGlassIcon size={14} weight="bold" aria-hidden className="shrink-0 text-icon" />
              <input
                ref={setBox}
                role="combobox"
                aria-expanded
                aria-label={label}
                value={query}
                onChange={(e) => (setQuery(e.target.value), setAt(0))}
                placeholder={t('search')}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-faint pointer-coarse:h-11 pointer-coarse:text-base"
              />
            </div>
          )}
          <div
            ref={(el) => {
              list.current = el;
              if (!searched) setBox(el);
            }}
            id={id}
            role="listbox"
            aria-label={label}
            tabIndex={-1}
            className="min-h-0 overflow-y-auto overscroll-contain p-1"
          >
            {found.map((g) => (
              <div key={g.title ?? ''} role="group" aria-label={g.title}>
                {g.title && <p className="px-2 pt-2 pb-1 text-xs font-[550] text-faint">{g.title}</p>}
                {g.options.map((o) => line(o))}
              </div>
            ))}
            {extra.map((o) => line(o, <PlusIcon size={14} weight="bold" className="shrink-0 text-icon" />))}
            {!rows.length && <p className="px-2 py-1.5 text-sm text-soft">{t('nothing')}</p>}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
