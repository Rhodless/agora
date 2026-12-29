'use client';

import { CircleNotchIcon, EyeIcon, EyeSlashIcon } from '@phosphor-icons/react';
import { Switch as RSwitch } from 'radix-ui';
import { type ComponentProps, type ReactNode, useId, useState } from 'react';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Tip } from './overlay';

/** With a finger, the touch area reaches 40 px around the control, without changing its drawing or the layout. */
export const HIT = 'relative pointer-coarse:after:absolute pointer-coarse:after:inset-[min(0px,50%-20px)]';

const VARIANTS = {
  primary: 'bg-blue text-white hover:bg-blue-hover active:bg-blue-hover',
  secondary: 'bg-paper text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] hover:bg-hover active:bg-active',
  quiet: 'text-soft hover:bg-hover hover:text-ink active:bg-active',
  danger: 'bg-red text-white hover:bg-red-hover active:bg-red-hover',
};
const SIZES = { sm: 'h-7 px-2.5 text-[13px]', md: 'h-8 px-3 text-sm' };

/** The look of a button, for a link that acts like one. One shape: radius 6, height 28 or 32. */
export const button = (
  variant: keyof typeof VARIANTS = 'secondary',
  className?: string,
  size: keyof typeof SIZES = 'md',
) =>
  cn(
    HIT,
    'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-[550] whitespace-nowrap transition-colors duration-100 select-none',
    SIZES[size],
    VARIANTS[variant],
    className,
  );

/** `loading` keeps the width and ignores the clicks. Not `disabled` then: the browser would drop the focus. */
export function Button({
  variant,
  size,
  loading,
  className,
  children,
  onClick,
  ...p
}: ComponentProps<'button'> & { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES; loading?: boolean }) {
  return (
    <button
      type="button"
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={button(variant, cn(p.disabled && 'bg-hover text-faint shadow-none hover:bg-hover', className), size)}
      {...p}
    >
      <span className={cn('inline-flex items-center gap-1.5', loading && 'invisible')}>{children}</span>
      {loading && <CircleNotchIcon size={14} weight="bold" aria-hidden className="absolute animate-spin" />}
    </button>
  );
}

/** A button that is only an icon. `label` is its name, and what shows when the pointer rests on it. */
export const IconButton = ({
  label,
  keys,
  side,
  active,
  className,
  ...p
}: ComponentProps<'button'> & { label: string; keys?: string; side?: 'top' | 'bottom'; active?: boolean }) => (
  <Tip label={label} keys={keys} side={side}>
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      className={cn(
        HIT,
        'inline-flex size-7 shrink-0 items-center justify-center rounded-md text-soft transition-colors duration-100 hover:bg-hover hover:text-ink active:bg-active',
        active && 'bg-active text-ink hover:bg-active',
        className,
      )}
      {...p}
    />
  </Tip>
);

// 16 px with a finger: below that, Safari zooms in on the field.
export const FIELD =
  'w-full rounded-md bg-paper text-ink outline-none pointer-coarse:text-base placeholder:text-faint shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-shadow duration-100 focus:shadow-[inset_0_0_0_1px_var(--color-blue),0_0_0_3px_#d3e6f9] aria-invalid:shadow-[inset_0_0_0_1px_var(--color-red)]';

export const Input = ({ className, ...p }: ComponentProps<'input'>) => (
  <input className={cn(FIELD, 'h-8 px-2.5 text-sm pointer-coarse:h-10', className)} {...p} />
);

/** With an eye, to read what was typed. */
export function PasswordInput({ className, ...p }: ComponentProps<'input'>) {
  const t = useT('common');
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <Input
        type={shown ? 'text' : 'password'}
        autoCapitalize="none"
        spellCheck={false}
        className={cn('pr-10', className)}
        {...p}
      />
      <IconButton
        label={t(shown ? 'hidePassword' : 'showPassword')}
        // The caret stays in the field.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setShown(!shown)}
        className="absolute inset-y-0 right-1.5 my-auto"
      >
        {shown ? <EyeSlashIcon size={18} weight="fill" /> : <EyeIcon size={18} weight="fill" />}
      </IconButton>
    </div>
  );
}

/** Grows with its text. */
export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => (
  <textarea
    className={cn(FIELD, 'field-sizing-content resize-none px-2.5 py-1.5 text-sm leading-normal', className)}
    {...p}
  />
);

/** A control with its name above it. Under it, what is wrong, then a hint: it often says how to correct. */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  /** Give the attributes to the control. */
  children: (control: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode;
}) {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[13px] font-[550]">
        {label}
      </label>
      {children({
        id,
        ...((error || hint) && { 'aria-describedby': note }),
        ...(error && { 'aria-invalid': true as const }),
      })}
      <div id={note} className="text-[13px] text-soft">
        {error && (
          <p role="alert" className="mt-1.5 text-red">
            {error}
          </p>
        )}
        {hint && <p className="mt-1.5">{hint}</p>}
      </div>
    </div>
  );
}

/** A few choices side by side, one of them taken. */
export function Choice<T extends string | number>({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: { value: T; label: ReactNode }[];
  value: T;
  onPick: (value: T) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label
          key={o.value}
          className="relative flex min-h-8 max-w-full items-center gap-2 rounded-md border border-line-strong px-3 font-[500] text-soft wrap-anywhere transition-colors duration-140 select-none hover:text-ink pointer-coarse:min-h-11 has-checked:border-ink has-checked:bg-wash has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue"
        >
          <input
            type="radio"
            name={name}
            className="absolute inset-0 cursor-pointer appearance-none rounded-md outline-none"
            checked={o.value === value}
            onChange={() => onPick(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export const Switch = ({ label, className, ...p }: ComponentProps<typeof RSwitch.Root> & { label: string }) => (
  <RSwitch.Root
    aria-label={label}
    className={cn(
      // The finger gets 44 px, the drawing keeps its size.
      'relative h-[18px] w-[30px] shrink-0 rounded-full bg-line-strong transition-colors duration-140 after:absolute after:-inset-3 data-[state=checked]:bg-blue',
      className,
    )}
    {...p}
  >
    <RSwitch.Thumb className="block size-[14px] translate-x-[2px] rounded-full bg-white transition-transform duration-140 data-[state=checked]:translate-x-[14px]" />
  </RSwitch.Root>
);
