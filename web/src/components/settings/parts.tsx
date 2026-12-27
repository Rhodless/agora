'use client';

import { CaretDownIcon, CheckIcon, EyeIcon, EyeSlashIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, IconButton, Input, Textarea } from '@/components/ui/controls';
import { Empty, Flag } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { usePatchSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import { LOCALES, type Locale, type SettingsPatch } from '@/lib/types';

export const PageHead = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
    <div className="min-w-0 flex-1 basis-64">
      <h1 className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{title}</h1>
      {children && <p className="mt-1 max-w-[60ch] text-sm text-pretty text-soft">{children}</p>}
    </div>
    {action}
  </header>
);

/** Says why nothing can be changed here. Without children: only an admin can. */
export function ReadOnlyNote({ children }: { children?: ReactNode }) {
  const t = useT('settings');
  return <p className="mb-4 rounded-md bg-wash px-3 py-2 text-sm text-soft">{children ?? t('readOnly')}</p>;
}

/** Label and explanation on the left, control on the right. `stack`: the control goes below, full width. */
export const SettingRow = ({
  label,
  hint,
  stack,
  mark,
  children,
}: {
  label: string;
  hint?: ReactNode;
  stack?: boolean;
  mark?: ReactNode;
  children: ReactNode;
}) => (
  <div
    className={cn(
      'flex flex-col gap-2 border-b border-line py-4 last:border-b-0',
      !stack && '@lg:flex-row @lg:items-center @lg:justify-between @lg:gap-8',
    )}
  >
    <div className="min-w-0 @lg:flex-1">
      <p className="flex min-h-5 items-center gap-2 text-sm font-[550]">
        {label}
        {mark}
      </p>
      {hint && <p className="mt-0.5 max-w-[60ch] text-[13px] text-soft">{hint}</p>}
    </div>
    <div className={cn('min-w-0', stack ? 'w-full' : '@lg:max-w-[60%] @lg:shrink-0')}>{children}</div>
  </div>
);

/** One answer among several, with what it means. */
export const Choice = ({
  label,
  hint,
  ...p
}: { label: string; hint: ReactNode } & Pick<
  ComponentProps<'input'>,
  'name' | 'checked' | 'onChange' | 'disabled'
>) => (
  <label
    className={cn(
      '-mx-2 flex items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-100',
      p.disabled ? 'cursor-default' : 'cursor-pointer hover:bg-hover',
    )}
  >
    <input type="radio" className="mt-[3px] size-3.5 shrink-0 accent-blue" {...p} />
    <span className="min-w-0">
      <span className={cn('block text-sm', p.disabled && 'text-faint')}>{label}</span>
      <span className="block text-[13px] text-soft">{hint}</span>
    </span>
  </label>
);

export function PasswordInput({ className, ...p }: ComponentProps<'input'>) {
  const t = useT('settings');
  const [visible, setVisible] = useState(false);
  return (
    <span className="relative block">
      <Input
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        spellCheck={false}
        className={cn('pr-9', className)}
        {...p}
      />
      <IconButton
        label={visible ? t('hidePassword') : t('showPassword')}
        size={24}
        className="absolute top-1 right-1 pointer-coarse:top-2 pointer-coarse:right-2"
        onClick={() => setVisible(!visible)}
      >
        {visible ? <EyeSlashIcon size={16} weight="fill" /> : <EyeIcon size={16} weight="fill" />}
      </IconButton>
    </span>
  );
}

/** `inherit`: the choice that follows the workspace, as value `null`. */
export function LocaleMenu<T extends Locale | null>({
  label,
  value,
  inherit,
  onChange,
}: {
  label: string;
  value: T;
  inherit?: string;
  onChange: (l: Locale | T) => void;
}) {
  const current = value ? LOCALES[value] : inherit;
  return (
    <Menu
      align="end"
      trigger={
        <Button aria-label={`${label}: ${current}`} className="max-w-full font-[400]">
          {value && <Flag locale={value} />}
          <span className="truncate">{current}</span>
          <CaretDownIcon size={12} weight="bold" className="text-icon" />
        </Button>
      }
    >
      {inherit && (
        <>
          <MenuItem checked={value === null} onSelect={() => value !== null && onChange(null as T)}>
            {inherit}
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      {(Object.keys(LOCALES) as Locale[]).map((l) => (
        <MenuItem key={l} icon={<Flag locale={l} />} checked={value === l} onSelect={() => value !== l && onChange(l)}>
          <span lang={l}>{LOCALES[l]}</span>
        </MenuItem>
      ))}
    </Menu>
  );
}

export function LoadError({ error, retry, busy }: { error: Error; retry: () => void; busy: boolean }) {
  const t = useT('settings');
  const c = useT('common');
  return (
    <Empty
      title={t('loadError')}
      action={
        <Button loading={busy} onClick={retry}>
          {c('retry')}
        </Button>
      }
    >
      {error.message}
    </Empty>
  );
}

export type SaveState = 'saving' | 'saved' | null;

/**
 * State of a save, for `SaveMark`. The hooks of api.ts show the value at once, tell their error and bring the old value
 * back: `run` only returns `false`.
 */
export function useSave() {
  const [state, setState] = useState<SaveState>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = async (send: () => Promise<unknown>) => {
    clearTimeout(timer.current);
    setState('saving');
    try {
      await send();
      setState('saved');
      timer.current = setTimeout(() => setState(null), 2200);
      return true;
    } catch {
      setState(null);
      return false;
    }
  };
  return { state, run };
}

/** One setting of the workspace, saved as soon as it changes. */
export function useSettingField() {
  const patch = usePatchSettings();
  const { state, run } = useSave();
  return { state, save: (v: SettingsPatch) => run(() => patch.mutateAsync(v)) };
}

export function SaveMark({ state }: { state: SaveState }) {
  const t = useT('settings');
  return (
    <span role="status" className="inline-flex text-xs font-[400] text-soft">
      <AnimatePresence mode="wait" initial={false}>
        {state && (
          <motion.span
            key={state}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="inline-flex items-center gap-1 whitespace-nowrap"
          >
            {state === 'saved' && <CheckIcon size={12} weight="bold" className="text-green" />}
            {t(state)}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/**
 * Field saved on blur or with Enter; Escape drops the typing. When saving fails, a long text stays in the field, marked
 * in red.
 */
export function AutoField({
  value,
  onSave,
  multiline,
  required,
  ...p
}: { value: string; onSave: (v: string) => Promise<boolean>; multiline?: boolean; required?: boolean } & Pick<
  ComponentProps<'input'>,
  'aria-label' | 'placeholder' | 'maxLength' | 'className' | 'spellCheck' | 'autoComplete'
>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const cancelled = useRef(false);
  const commit = async () => {
    const next = draft?.trim();
    if (cancelled.current || next === undefined || next === value || (required && !next)) {
      cancelled.current = false;
      setFailed(false);
      return setDraft(null);
    }
    const kept = !(await onSave(next)) && !!multiline;
    setFailed(kept);
    if (kept) return;
    // Typing resumed while saving must not be erased.
    setDraft((d) => (d === draft ? null : d));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (isComposing(e)) return;
    if (e.key === 'Escape') cancelled.current = true;
    if (e.key === 'Escape' || (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey))) e.currentTarget.blur();
  };
  const shared = {
    ...p,
    'aria-invalid': failed || undefined,
    value: draft ?? value,
    onBlur: () => void commit(),
    onKeyDown,
  };
  return multiline ? (
    <Textarea {...(shared as ComponentProps<'textarea'>)} onChange={(e) => setDraft(e.target.value)} />
  ) : (
    <Input {...shared} onChange={(e) => setDraft(e.target.value)} />
  );
}
