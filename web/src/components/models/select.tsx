'use client';

import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useId, useMemo, useState } from 'react';
import { useShown } from '@/components/ui/active-option';
import { HIT } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { Menu, MenuItem, Popover } from '@/components/ui/overlay';
import { cn } from '@/lib/cn';
import { useLabels, useT } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import type { Provider } from '@/lib/types';
import { effortsOf, findModels, modelOf, needsModel, typedId } from './util';

export const LINK = 'text-blue-ink underline decoration-[#a9cbea] underline-offset-2 hover:decoration-current';

/** A caption above a control that is not a plain input. `form`: drawn like the `Field`s around it. */
export const Labelled = ({
  label,
  hint,
  form,
  children,
}: {
  label: string;
  hint?: ReactNode;
  form?: boolean;
  children: ReactNode;
}) => (
  <div className="min-w-0">
    <p className={cn('mb-1 text-[13px]', form ? 'font-[550] text-ink' : 'text-soft')}>{label}</p>
    {children}
    {hint && <div className="mt-1 text-[13px] text-soft">{hint}</div>}
  </div>
);

/** A setting that cannot be changed, in the exact place of its control. */
export const Value = ({ ready = true, children }: { ready?: boolean; children: ReactNode }) =>
  ready ? (
    <p className="flex items-center text-sm wrap-anywhere @lg:min-h-8">{children}</p>
  ) : (
    <Skeleton className="my-0.5 w-28 @lg:my-2" />
  );

/** Button of a list of choices: a field showing its value, which is part of the name read aloud. */
export function Select({
  label,
  value,
  ready = true,
  icon,
  className,
  ...p
}: Omit<ComponentProps<'button'>, 'value' | 'children'> & {
  label: string;
  value: string;
  ready?: boolean;
  icon?: ReactNode;
}) {
  const t = useT('models.pick');
  return (
    <button
      type="button"
      disabled={!ready}
      aria-busy={!ready || undefined}
      aria-label={ready ? t('valueOf', { label, value }) : t('loading', { label })}
      className={cn(
        HIT,
        'flex h-8 w-full items-center gap-2 rounded-md bg-paper pr-2.5 pl-3 text-left text-sm shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover data-[state=open]:bg-hover pointer-coarse:h-10',
        className,
      )}
      {...p}
    >
      {ready && icon}
      <span className="min-w-0 flex-1 truncate">{ready ? value : <Skeleton className="w-28" />}</span>
      <CaretDownIcon size={12} weight="bold" className="shrink-0 text-icon" />
    </button>
  );
}

/** Says the choice in words. A default says what it is worth when the provider tells. */
export function useChoiceNames() {
  const c = useT('common');
  const t = useT('models.pick');
  const { effort: effortName } = useLabels();
  return {
    model(p: Provider | undefined, id: string | null) {
      const name = modelOf(p, id)?.name ?? id ?? p?.defaultModel;
      if (id) return name!;
      return name ? c('defaultOf', { value: name }) : needsModel(p) ? t('choose') : c('default');
    },
    effort(p: Provider | undefined, model: string | null, effort: string | null) {
      if (effort) return effortName(effort);
      if (!effortsOf(p, model).length) return t('noEffort');
      const usual = modelOf(p, model)?.defaultEffort;
      return usual ? c('defaultOf', { value: effortName(usual) }) : c('default');
    },
  };
}

export function ModelPicker({
  label,
  provider,
  value,
  ready,
  onPick,
}: {
  label: string;
  provider: Provider | undefined;
  value: string | null;
  ready?: boolean;
  onPick: (id: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const names = useChoiceNames();
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      className="w-(--radix-popover-trigger-width) min-w-[min(420px,calc(100vw-20px))]"
      trigger={<Select label={label} ready={ready} value={names.model(provider, value)} />}
    >
      <ModelList
        provider={provider}
        value={value}
        onPick={(id) => {
          setOpen(false);
          if (id !== value) onPick(id);
        }}
      />
    </Popover>
  );
}

type Line = { id: string | null; name: string; code?: string; text?: string; legacy?: boolean; typed?: boolean };

/**
 * Every model of the provider, searched by name, description or id. Whatever is typed can be used as an exact id:
 * vendors ship models before lists know them.
 */
function ModelList({
  provider,
  value,
  onPick,
}: {
  provider: Provider | undefined;
  value: string | null;
  onPick: (id: string | null) => void;
}) {
  const t = useT('models');
  const names = useChoiceNames();
  const id = useId();
  const [q, setQ] = useState('');
  const [active, setActive] = useState<number | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `names` is made of the same translations as `t`, and is new at every render.
  const lines = useMemo(() => {
    const models = provider?.models ?? [];
    const found: Line[] = findModels(models, q).map((m) => ({
      id: m.id,
      name: m.name,
      code: m.id === m.name ? undefined : m.id,
      text: m.description,
      legacy: m.legacy,
    }));
    const typed = typedId(models, q);
    if (typed) found.push({ id: typed, name: t('pick.use', { id: typed }), typed: true });
    if (q.trim()) return found;
    const byHand: Line[] =
      value && !models.some((m) => m.id === value) ? [{ id: value, name: value, text: t('pick.typed') }] : [];
    const usual: Line[] = needsModel(provider)
      ? []
      : [{ id: null, name: names.model(provider, null), text: t('pick.defaultHint') }];
    return [...usual, ...byHand, ...found];
  }, [provider, q, value, t]);

  // Opens on the current choice. While searching, an exact id wins over a name that only looks like it.
  const start = Math.max(
    0,
    lines.findIndex((l) => l.id === (q.trim() || value)),
  );
  const at = Math.min(active ?? start, lines.length - 1);
  useShown(`${id}-${at}`);

  const onKeyDown = (e: KeyboardEvent) => {
    if (isComposing(e) || !lines.length) return;
    const move = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
    if (move) {
      e.preventDefault();
      setActive(
        Math.abs(move) === 1
          ? (at + move + lines.length) % lines.length
          : Math.max(0, Math.min(lines.length - 1, at + move)),
      );
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (lines[at]) onPick(lines[at].id);
    }
  };

  return (
    <div className="flex max-h-[calc(var(--radix-popover-content-available-height)-8px)] flex-col">
      <input
        role="combobox"
        aria-expanded
        aria-controls={id}
        aria-activedescendant={lines.length ? `${id}-${at}` : undefined}
        aria-label={t('pick.search')}
        placeholder={t('pick.search')}
        value={q}
        maxLength={200}
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        onChange={(e) => (setQ(e.target.value), setActive(null))}
        onKeyDown={onKeyDown}
        className="-mx-1 -mt-1 mb-1 h-9 shrink-0 rounded-t-lg border-b border-line bg-side px-3 text-sm placeholder:text-faint pointer-coarse:h-11 pointer-coarse:text-base"
      />
      <div
        id={id}
        role="listbox"
        aria-label={t('pick.search')}
        className="max-h-[360px] min-h-0 overflow-y-auto overscroll-contain"
      >
        {lines.map((l, i) => (
          <div key={l.typed ? 'typed' : (l.id ?? '')} role="presentation">
            {l.legacy && !lines[i - 1]?.legacy && (
              <p className="px-2 pt-2 pb-1 text-xs font-[550] text-faint">{t('providers.older')}</p>
            )}
            <div
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === at}
              aria-label={
                l.id === value && !l.typed
                  ? t('pick.selected', { label: l.name })
                  : [l.name, l.code, l.text].filter(Boolean).join(', ')
              }
              onMouseMove={() => i !== at && setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(l.id)}
              className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1 select-none aria-selected:bg-hover pointer-coarse:min-h-10"
            >
              <ModelText {...l} />
              {l.id === value && !l.typed && <CheckIcon size={14} weight="bold" className="shrink-0 text-ink" />}
            </div>
          </div>
        ))}
        {!lines.length && q && (
          <p className="px-2 py-1.5 text-sm text-soft">{t(/\s/.test(q.trim()) ? 'pick.noneSpace' : 'pick.none')}</p>
        )}
        {!q && !provider?.models.length && <p className="px-2 py-1.5 text-[13px] text-soft">{t('pick.empty')}</p>}
      </div>
    </div>
  );
}

/** Name, exact id and description of a model, on one or two lines. */
export const ModelText = ({ name, code, text }: { name: string; code?: string; text?: string }) => (
  <span className="min-w-0 flex-1">
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="min-w-0 truncate text-sm">{name}</span>
      {code && <span className="min-w-12 shrink-[3] truncate font-mono text-xs text-faint">{code}</span>}
    </span>
    {text && <span className="block truncate text-[13px] text-soft">{text}</span>}
  </span>
);

export function EffortPicker({
  label,
  provider,
  model,
  value,
  ready = true,
  onPick,
}: {
  label: string;
  provider: Provider | undefined;
  model: string | null;
  value: string | null;
  ready?: boolean;
  onPick: (effort: string | null) => void;
}) {
  const names = useChoiceNames();
  const levels = effortsOf(provider, model);
  if (ready && !levels.length && !value)
    return (
      <p className="flex h-8 items-center text-sm text-soft pointer-coarse:h-10">
        {names.effort(provider, model, value)}
      </p>
    );
  return (
    <Menu
      className="w-(--radix-dropdown-menu-trigger-width)"
      trigger={<Select label={label} ready={ready} value={names.effort(provider, model, value)} />}
    >
      {[null, ...levels].map((e) => (
        <MenuItem key={e ?? ''} checked={e === value} onSelect={() => e !== value && onPick(e)}>
          {names.effort(provider, model, e)}
        </MenuItem>
      ))}
    </Menu>
  );
}
