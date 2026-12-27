'use client';

import { ArrowLeftIcon, CaretDownIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { createContext, type ReactNode, use, useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import { isComposing } from '@/lib/platform';
import { session } from '@/lib/storage';

/** `dir`: 1 when the setup moves forward, -1 when it goes back. */
export const Nav = createContext<{ back?: () => void; dir: number }>({ dir: 1 });

// Without storage, what is typed lasts as long as the page.
let kept = session.read<Record<string, unknown>>('setup', {});
function keep(next: typeof kept) {
  kept = next;
  session.write('setup', kept);
}
/** What was typed in a step survives going back and forth, and reloading. In this tab only, and never a password. */
export function useAnswer<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => (key in kept ? (kept[key] as T) : initial));
  return [value, (v: T) => (keep({ ...kept, [key]: v }), set(v))] as const;
}
/** The setup is over. */
export const forget = () => keep({});

export interface Action {
  label?: string;
  run?: () => void;
  /** Id of a form of the content, sent instead of `run`. */
  submits?: string;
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
const BUSY =
  'form, a, button, input:not([type=radio]), textarea, select, [contenteditable=true], [role=menu], [role=listbox], [role=combobox]';

/**
 * One step: its title, its content, and the bar that moves on. Only the content slides, the bar stays under the
 * pointer. `form`: the content is made of fields, sent by Enter from any of them.
 */
export function StepPage({
  title,
  lead,
  mark,
  form,
  next,
  skip,
  children,
}: {
  title: string;
  lead?: ReactNode;
  /** The first screen shows the logo in full, the others keep it in the corner. */
  mark?: boolean;
  form?: boolean;
  next: Action;
  skip?: Action;
  children: ReactNode;
}) {
  const t = useT('setup');
  const { back, dir } = use(Nav);
  const present = useIsPresent();
  const content = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const go = useRef<HTMLButtonElement>(null);
  const waiting = next.loading || skip?.loading;
  const submits = form ? 'setup-page' : next.submits;

  // A new step is announced by its title, unless it starts with a field.
  useEffect(() => {
    if (!content.current?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!present) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || isComposing(e) || e.repeat || e.shiftKey || e.altKey) return;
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
      {/* The padding of the scroll: a field that takes the focus keeps the line below it, its error, above the bar. */}
      <div className="relative min-h-0 flex-1 scroll-pb-24 overflow-x-clip overflow-y-auto">
        {!mark && <img src="/logo.svg" alt="" width={20} height={20} className="absolute top-5 left-5 size-5" />}
        <motion.div
          ref={content}
          inert={!present}
          custom={dir}
          variants={SLIDE}
          initial="from"
          animate="here"
          exit="gone"
          className="@container mx-auto w-full max-w-[600px] px-5 pt-[9vh] pb-24 sm:pt-[13vh]"
        >
          {mark && <img src="/logo.svg" alt="" width={40} height={40} className="mb-5 size-10" />}
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-[26px] leading-tight font-semibold tracking-[-0.015em] text-balance wrap-anywhere outline-none"
          >
            {title}
          </h1>
          {lead && <div className="mt-2 text-[15px] text-pretty wrap-anywhere text-soft">{lead}</div>}
          <div className="mt-7">
            {form ? (
              // method="post": a form sent before the page is ready never puts a password in the address.
              <form
                id="setup-page"
                method="post"
                noValidate
                onSubmit={(e) => (e.preventDefault(), !waiting && !next.disabled && next.run?.())}
              >
                {children}
              </form>
            ) : (
              children
            )}
          </div>
        </motion.div>
      </div>
      <footer
        data-bar
        inert={!present}
        className="shrink-0 border-t border-line bg-paper pb-[env(safe-area-inset-bottom)]"
      >
        <div className="mx-auto flex w-full max-w-[600px] flex-wrap items-center gap-2 px-5 py-3">
          {back && (
            <Button variant="ghost" size="lg" disabled={waiting} onClick={back} className="-ml-4">
              <ArrowLeftIcon size={16} weight="bold" />
              {t('back')}
            </Button>
          )}
          {skip && (
            <Button
              variant="ghost"
              size="lg"
              loading={skip.loading}
              disabled={next.loading || skip.disabled}
              onClick={skip.run}
              className="ml-auto"
            >
              {skip.label}
            </Button>
          )}
          <Button
            ref={go}
            variant={next.quiet ? 'secondary' : 'primary'}
            size="lg"
            loading={next.loading}
            disabled={skip?.loading || next.disabled}
            type={submits ? 'submit' : 'button'}
            form={submits}
            // The bar stays under the pointer: the second half of a double click would press the button of the next
            // step.
            onClick={(e) => (e.detail > 1 ? e.preventDefault() : !submits && next.run?.())}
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
  <p
    role="status"
    className={cn('animate-fade rounded-md bg-wash px-3 py-2.5 text-sm text-pretty text-soft', className)}
  >
    {children}
  </p>
);

/** A line that opens on settings which already have a good value: `value` says which. */
export function Fold({ title, value, children }: { title: string; value: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="border-t border-line">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
          className="flex min-h-11 w-full items-center gap-3 py-2 text-left text-sm"
        >
          <span className="min-w-0 flex-1 font-[550]">{title}</span>
          <span className="max-w-1/2 truncate text-soft tabular-nums">{value}</span>
          <CaretDownIcon
            size={12}
            weight="bold"
            className={cn('shrink-0 text-icon transition-transform duration-200 ease-out', open && 'rotate-180')}
          />
        </button>
      </h2>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: EASE }}
            // 4 px on each side: the focus ring of the fields is not cut.
            className="-mx-1 overflow-clip px-1"
          >
            <div className="pt-1 pb-5">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
