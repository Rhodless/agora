'use client';

import { CaretDownIcon, CircleNotchIcon } from '@phosphor-icons/react';
import { Switch as RSwitch } from 'radix-ui';
import { type ComponentProps, type ReactNode, useId } from 'react';
import { cn } from '@/lib/cn';

const VARIANTS = {
  primary: 'bg-blue text-white hover:bg-blue-hover',
  secondary: 'border border-line-strong bg-paper text-ink hover:bg-wash',
  quiet: 'text-soft hover:bg-hover hover:text-ink',
  danger: 'bg-red text-white hover:bg-red-hover',
};

/** The look of a button, for a link that acts like one. */
export const button = (variant: keyof typeof VARIANTS = 'secondary', className?: string) =>
  cn(
    'relative inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-[9px] px-[18px] text-[16px] font-[550] whitespace-nowrap transition-colors duration-140 select-none',
    VARIANTS[variant],
    variant === 'quiet' && 'px-3 font-[500]',
    className,
  );

/**
 * `loading` keeps the width and ignores the clicks. Not `disabled` then: the browser would drop the focus.
 */
export function Button({
  variant,
  loading,
  className,
  children,
  onClick,
  ...p
}: ComponentProps<'button'> & { variant?: keyof typeof VARIANTS; loading?: boolean }) {
  return (
    <button
      type="button"
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={loading ? (e) => e.preventDefault() : onClick}
      className={button(variant, cn(p.disabled && 'border-0 bg-hover text-faint hover:bg-hover', className))}
      {...p}
    >
      <span className={cn('inline-flex items-center gap-2', loading && 'invisible')}>{children}</span>
      {loading && <CircleNotchIcon size={18} weight="bold" aria-hidden className="absolute animate-spin" />}
    </button>
  );
}

/** A button that is only an icon. `label` is its name, and what shows when the pointer rests on it. */
export const IconButton = ({ label, className, ...p }: ComponentProps<'button'> & { label: string }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    className={cn(
      'inline-flex size-11 shrink-0 items-center justify-center rounded-[9px] text-soft transition-colors duration-140 hover:bg-hover hover:text-ink data-[state=open]:bg-hover data-[state=open]:text-ink',
      className,
    )}
    {...p}
  />
);

const FIELD =
  'w-full rounded-[9px] border border-line-strong bg-paper text-[16px] text-ink transition-colors duration-140 placeholder:text-faint focus:border-blue focus:outline-none disabled:bg-wash disabled:text-faint aria-invalid:border-red';

export const Input = ({ className, ...p }: ComponentProps<'input'>) => (
  <input className={cn(FIELD, 'h-11 px-3', className)} {...p} />
);

/** Grows with its text. */
export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => (
  <textarea className={cn(FIELD, 'field-sizing-content resize-none px-3 py-[9px]', className)} {...p} />
);

/** The list of the browser itself: `<option>`s inside. */
export const Select = ({ className, ...p }: ComponentProps<'select'>) => (
  <span className={cn('relative inline-flex', className)}>
    <select className={cn(FIELD, 'h-11 appearance-none truncate pr-9 pl-3')} {...p} />
    <CaretDownIcon
      size={14}
      weight="bold"
      aria-hidden
      className="pointer-events-none absolute top-[15px] right-3 text-icon"
    />
  </span>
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
      <label htmlFor={id} className="mb-1.5 block text-[16px] font-[550]">
        {label}
      </label>
      {children({
        id,
        ...((error || hint) && { 'aria-describedby': note }),
        ...(error && { 'aria-invalid': true as const }),
      })}
      <div id={note} className="text-[15px] text-soft">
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
          className="relative flex min-h-11 items-center gap-2 rounded-[9px] border border-line-strong px-3.5 text-[16px] font-[500] text-soft transition-colors duration-140 select-none hover:text-ink has-checked:border-ink has-checked:bg-wash has-checked:text-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue"
        >
          <input
            type="radio"
            name={name}
            className="absolute inset-0 cursor-pointer appearance-none rounded-[9px] outline-none"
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
      'relative h-6 w-10 shrink-0 rounded-full bg-line-strong transition-colors duration-140 after:absolute after:-inset-2.5 data-[state=checked]:bg-ink',
      className,
    )}
    {...p}
  >
    <RSwitch.Thumb className="block size-[18px] translate-x-[3px] rounded-full bg-white transition-transform duration-140 data-[state=checked]:translate-x-[19px]" />
  </RSwitch.Root>
);
