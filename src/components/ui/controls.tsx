'use client';

import { CircleNotchIcon } from '@phosphor-icons/react';
import { Switch as RSwitch } from 'radix-ui';
import { type ComponentProps, type ReactNode, useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/cn';
import { Tip } from './overlay';

export const Spinner = ({ size = 14, className }: { size?: number; className?: string }) => (
  <CircleNotchIcon size={size} weight="bold" className={cn('animate-spin', className)} aria-hidden />
);

/** Au doigt, la zone de toucher atteint 40 px autour du contrôle, sans changer son dessin ni la mise en page. */
export const HIT = 'relative pointer-coarse:after:absolute pointer-coarse:after:inset-[min(0px,50%-20px)]';

const VARIANTS = {
  primary: 'bg-blue text-white hover:bg-blue-hover active:bg-blue-hover',
  secondary: 'bg-paper text-ink shadow-[inset_0_0_0_1px_var(--color-line-strong)] hover:bg-hover active:bg-active',
  ghost: 'text-ink hover:bg-hover active:bg-active',
  danger: 'bg-red text-white hover:bg-red-hover active:bg-red-hover',
};

export type ButtonProps = ComponentProps<'button'> & { variant?: keyof typeof VARIANTS; size?: 'sm' | 'md' | 'lg'; loading?: boolean };

/** Une seule forme de bouton : rayon 6, hauteur 28 / 32 / 40. `loading` garde la largeur et bloque le double envoi. */
export function Button({ variant = 'secondary', size = 'md', loading, disabled, className, children, type = 'button', ...p }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        HIT,
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md font-[550] whitespace-nowrap transition-colors duration-100 select-none',
        { sm: 'h-7 px-2.5 text-[13px]', md: 'h-8 px-3 text-sm', lg: 'h-10 px-4 text-[15px]' }[size],
        VARIANTS[variant],
        disabled && !loading && 'bg-hover text-faint shadow-none hover:bg-hover',
        className,
      )}
      {...p}
    >
      <span className={cn('inline-flex items-center gap-1.5', loading && 'opacity-0')}>{children}</span>
      {loading && <Spinner className="absolute" />}
    </button>
  );
}

/** Bouton icône carré, toujours nommé : `label` sert d'infobulle et de nom accessible. */
export function IconButton({
  label, size = 28, active, keys, side, className, children, ...p
}: ComponentProps<'button'> & { label: string; size?: number; active?: boolean; keys?: string; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tip label={label} keys={keys} side={side}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={active}
        style={{ width: size, height: size }}
        className={cn(
          HIT,
          'inline-flex shrink-0 items-center justify-center rounded-md text-soft transition-colors duration-100 hover:bg-hover hover:text-ink active:bg-active disabled:text-line-strong disabled:hover:bg-transparent',
          active && 'bg-active text-ink hover:bg-active',
          className,
        )}
        {...p}
      >
        {children}
      </button>
    </Tip>
  );
}

// 16 px au doigt : en dessous, Safari zoome sur le champ.
const FIELD =
  'w-full rounded-md bg-paper text-ink pointer-coarse:text-base placeholder:text-faint shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-shadow duration-100 focus:shadow-[inset_0_0_0_1px_var(--color-blue),0_0_0_3px_#d3e6f9] disabled:bg-wash disabled:text-faint aria-invalid:shadow-[inset_0_0_0_1px_var(--color-red)]';

export const Input = ({ className, big, ...p }: ComponentProps<'input'> & { big?: boolean }) => (
  <input className={cn(FIELD, big ? 'h-10 px-3 text-[15px]' : 'h-8 px-2.5 text-sm pointer-coarse:h-10', className)} {...p} />
);

/** Zone de texte qui grandit avec son contenu. */
export function Textarea({ className, value, ...p }: ComponentProps<'textarea'>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return <textarea ref={ref} rows={2} value={value} className={cn(FIELD, 'resize-none px-2.5 py-1.5 text-sm leading-normal', className)} {...p} />;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-[550] text-ink">{label}</span>
      {children}
      {error ? <span role="alert" className="mt-1 block text-[13px] text-red">{error}</span> : hint && <span className="mt-1 block text-[13px] text-soft">{hint}</span>}
    </label>
  );
}

export const Switch = ({ label, ...p }: ComponentProps<typeof RSwitch.Root> & { label: string }) => (
  <RSwitch.Root
    aria-label={label}
    className={cn(HIT, 'h-[18px] w-[30px] shrink-0 rounded-full bg-line-strong transition-colors duration-150 disabled:bg-hover data-[state=checked]:bg-blue')}
    {...p}
  >
    <RSwitch.Thumb className="block size-[14px] translate-x-[2px] rounded-full bg-white shadow-sm transition-transform duration-150 ease-out data-[state=checked]:translate-x-[14px]" />
  </RSwitch.Root>
);

export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="rounded bg-hover px-1 font-sans text-xs text-soft">{children}</kbd>
);
