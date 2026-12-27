'use client';

import { CheckIcon, PlusIcon } from '@phosphor-icons/react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { fold } from '@/lib/fold';
import { useT } from '@/lib/i18n';

export interface Option {
  id: string;
  /** Text searched, and read by screen readers. */
  label: string;
  node: ReactNode;
  checked?: boolean;
  group?: string;
}

/** Input methods (Japanese, Chinese) use Enter and arrows to compose. Safari ends the composition before the key: only code 229 tells. */
export const isComposing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

/** Searchable list, to put in a `Popover`. Focus stays in the field, arrows move the selection. */
export function Combo({ placeholder, options, onPick, onCreate, before, onBackspace, search = true, start = 0, last }: {
  placeholder: string;
  options: Option[];
  onPick: (id: string) => void;
  onCreate?: (text: string) => void;
  before?: ReactNode;
  /** Backspace in an empty field. */
  onBackspace?: () => void;
  /** False for a short list: the field disappears, the keyboard works the same. */
  search?: boolean;
  /** Active row on opening. */
  start?: number;
  /** Row that stays under a rule whatever is searched. Receives the searched text. */
  last?: { label: string; onPick: (text: string) => void };
}) {
  const t = useT('problems');
  const id = useId();
  const [q, setQ] = useState('');
  const [active, setActive] = useState(start);
  const list = useRef<HTMLDivElement>(null);
  const text = q.trim().replace(/\s+/g, ' ');
  const shown = options.filter((o) => fold(o.label).includes(fold(text)));
  const creatable = !!onCreate && !!text && !options.some((o) => fold(o.label) === fold(text));
  const count = shown.length + (creatable || last ? 1 : 0);
  const at = Math.min(active, count - 1);

  // `void`: recent Chromium returns a promise from scrollIntoView, which React would take for a cleanup function.
  useEffect(() => void list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [at]);

  const pick = (i: number) => {
    if (i < shown.length) onPick(shown[i].id);
    else if (last) return last.onPick(text);
    else onCreate?.(text);
    setQ('');
    // The full list comes back: stay on the picked row instead of jumping to the top.
    setActive(i < shown.length ? options.indexOf(shown[i]) : 0);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (isComposing(e)) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && count) {
      e.preventDefault();
      setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + count) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (count) pick(at);
    } else if (e.key === 'Backspace' && !q) onBackspace?.();
  };
  const row = (i: number) => ({
    id: `${id}-${i}`,
    role: 'option',
    'aria-selected': i === at,
    onMouseMove: () => i !== at && setActive(i),
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => pick(i),
    className: 'flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-sm select-none aria-selected:bg-hover sm:min-h-7 pointer-coarse:min-h-10',
  });

  return (
    // Free height of the `Popover` minus its padding: with the keyboard open, the list shrinks instead of leaving the screen.
    <div className="flex max-h-[calc(var(--radix-popover-content-available-height)-8px)] flex-col">
      <div className={search ? '-mx-1 -mt-1 mb-1 flex flex-wrap items-center gap-1 rounded-t-lg border-b border-line bg-side px-2 py-1.5' : 'sr-only'}>
        {before}
        <input
          role="combobox"
          aria-expanded
          aria-controls={id}
          aria-activedescendant={count ? `${id}-${at}` : undefined}
          aria-label={placeholder}
          placeholder={placeholder}
          value={q}
          readOnly={!search}
          maxLength={40}
          onChange={(e) => (setQ(e.target.value), setActive(0))}
          onKeyDown={onKeyDown}
          className="h-6 min-w-24 flex-1 bg-transparent px-0.5 text-sm placeholder:text-faint pointer-coarse:h-8 pointer-coarse:text-base"
        />
      </div>
      <div ref={list} id={id} role="listbox" aria-label={placeholder} className="max-h-[330px] min-h-0 overflow-y-auto">
        {shown.map((o, i) => (
          <div key={o.id} role="presentation">
            {o.group && o.group !== shown[i - 1]?.group && <p className="px-2 pt-1.5 pb-1 text-xs font-[550] text-faint">{o.group}</p>}
            <div {...row(i)} aria-label={o.checked ? t('combo.selected', { label: o.label }) : o.label}>
              <span className="flex min-w-0 flex-1 items-center">{o.node}</span>
              {o.checked && <CheckIcon size={14} weight="bold" className="shrink-0 text-ink" />}
            </div>
          </div>
        ))}
        {creatable && (
          <div {...row(shown.length)}>
            <PlusIcon size={14} weight="bold" className="shrink-0 text-soft" />
            <span className="min-w-0 truncate">{t('combo.create', { text })}</span>
          </div>
        )}
        {!shown.length && !creatable && <p className="px-2 py-1.5 text-sm text-soft">{t(text ? 'combo.noResult' : onCreate ? 'combo.typeToCreate' : 'combo.empty')}</p>}
      </div>
      {last && (
        <div className="-mx-1 mt-1 border-t border-line px-1 pt-1">
          <div {...row(shown.length)}>{last.label}</div>
        </div>
      )}
    </div>
  );
}
