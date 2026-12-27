'use client';

import { ArrowLeftIcon } from '@phosphor-icons/react';
import { motion, useIsPresent } from 'motion/react';
import { createContext, type ReactNode, use, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';

/** `dir`: 1 when the setup moves forward, -1 when it goes back. */
export const Nav = createContext<{ back?: () => void; dir: number }>({ dir: 1 });

const kept = new Map<string, unknown>();
/** What was typed in a step survives going back and forth. In memory only, and never a password. */
export function useKept<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => (kept.has(key) ? (kept.get(key) as T) : initial));
  return [value, (v: T) => (kept.set(key, v), set(v))] as const;
}

export interface Action {
  label?: string;
  run: () => void;
  loading?: boolean;
  disabled?: boolean;
  /** Not the main action of the screen: the step has a form with its own button. */
  quiet?: boolean;
}

const SLIDE = {
  from: (dir: number) => ({ opacity: 0, x: dir * 28 }),
  here: { opacity: 1, x: 0 },
  gone: (dir: number) => ({ opacity: 0, x: dir * -28, transition: { duration: 0.14 } }),
};
/** Where Enter already means something else. */
const BUSY = 'form, a, button, input:not([type=radio]), textarea, select, [contenteditable=true], [role=menu], [role=listbox], [role=combobox]';

/**
 * One step: its title, its content, and the bar that moves on. Only the content slides, the bar stays under the pointer.
 * `form`: the content is made of fields, sent by Enter from any of them.
 */
export function Page({ title, lead, form, next, skip, children }: { title: string; lead?: ReactNode; form?: boolean; next: Action; skip?: Action; children: ReactNode }) {
  const t = useT('setup');
  const { back, dir } = use(Nav);
  const present = useIsPresent();
  const content = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  const waiting = next.loading || skip?.loading;

  // A new step is announced by its title, unless it starts with a field.
  useEffect(() => {
    if (!content.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.repeat || e.shiftKey || e.altKey) return;
      const at = e.target instanceof Element ? e.target : document.body;
      if (at.closest('[role=dialog], [role=alertdialog]')) return;
      // Ctrl or Cmd + Enter also leaves a text of several lines.
      if (at.closest((e.metaKey || e.ctrlKey) && !form ? 'form' : BUSY)) return;
      e.preventDefault();
      go.current?.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [present, form]);

  return (
    <>
      <div className="min-h-0 flex-1 overflow-x-clip overflow-y-auto">
        <motion.div ref={content} inert={!present} custom={dir} variants={SLIDE} initial="from" animate="here" exit="gone" className="@container mx-auto w-full max-w-[600px] px-5 pt-[9vh] pb-12 sm:pt-[13vh]">
          <h1 ref={heading} tabIndex={-1} className="text-[26px] leading-tight font-semibold tracking-[-0.015em] text-balance wrap-anywhere outline-none">{title}</h1>
          {lead && <div className="mt-2 text-[15px] text-pretty wrap-anywhere text-soft">{lead}</div>}
          <div className="mt-7">
            {form ? (
              // method="post": a form sent before the page is ready never puts a password in the address.
              <form id="setup-page" method="post" noValidate onSubmit={(e) => (e.preventDefault(), !waiting && !next.disabled && next.run())}>{children}</form>
            ) : (
              children
            )}
          </div>
        </motion.div>
      </div>
      <footer inert={!present} className="shrink-0 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex w-full max-w-[600px] flex-wrap items-center gap-2 px-5 py-3">
          {back && (
            <Button variant="ghost" size="lg" disabled={waiting} onClick={back} className="-ml-4">
              <ArrowLeftIcon size={16} weight="bold" />
              {t('back')}
            </Button>
          )}
          {skip && <Button variant="ghost" size="lg" loading={skip.loading} disabled={waiting || skip.disabled} onClick={skip.run} className="ml-auto">{skip.label}</Button>}
          <Button
            ref={go}
            variant={next.quiet ? 'secondary' : 'primary'}
            size="lg"
            loading={next.loading}
            disabled={waiting || next.disabled}
            {...(form ? { type: 'submit' as const, form: 'setup-page' } : { onClick: next.run })}
            className={cn('min-w-28', skip ? 'max-sm:w-full' : 'ml-auto')}
          >
            {next.label ?? t('continue')}
          </Button>
        </div>
      </footer>
    </>
  );
}

/** Says what is missing and what it changes, without stopping anyone. */
export const Aside = ({ className, children }: { className?: string; children: ReactNode }) => (
  <p role="status" className={cn('animate-fade rounded-md bg-wash px-3 py-2.5 text-sm text-pretty text-soft', className)}>{children}</p>
);
