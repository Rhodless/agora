'use client';

import { XIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useSyncExternalStore } from 'react';
import { useT } from '@/lib/i18n';

interface Toast {
  id: number;
  text: string;
  action?: { label: string; onClick: () => void };
  timer?: number;
}

// One message at a time: the last one is the one that matters.
let shown: Toast | null = null;
let next = 1;
const subs = new Set<() => void>();
const set = (t: Toast | null) => ((shown = t), subs.forEach((f) => f()));
const hold = (t: Toast) => window.clearTimeout(t.timer);
/** Leaves the time to read it, and more to press its button. */
const start = (t: Toast) => {
  hold(t);
  t.timer = window.setTimeout(() => shown === t && set(null), t.action ? 10_000 : 6000);
};

/** Says what has just happened, or why it did not. */
export function toast(text: string, action?: Toast['action']) {
  if (shown) hold(shown);
  const t: Toast = { id: next++, text, action };
  start(t);
  set(t);
}

export function Toaster() {
  const t = useT('common');
  const item = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => shown,
    () => null,
  );
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-6 z-[70] flex justify-center px-4">
      <AnimatePresence mode="popLayout">
        {item && (
          <motion.div
            key={item.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            // Someone is reading it, or about to press its button: it waits.
            onPointerEnter={() => hold(item)}
            onPointerLeave={() => start(item)}
            onFocus={() => hold(item)}
            onBlur={() => start(item)}
            className="pointer-events-auto flex max-w-lg items-center gap-1 rounded-[8px] bg-ink py-0.5 pr-0.5 pl-3.5 text-white"
          >
            <span className="min-w-0 py-1.5 wrap-anywhere">{item.text}</span>
            {item.action && (
              <button
                type="button"
                className="min-h-8 shrink-0 rounded-[6px] px-2.5 font-[600] text-[#8cc4fa] hover:bg-[#45433e]"
                onClick={() => (item.action?.onClick(), set(null))}
              >
                {item.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label={t('close')}
              onClick={() => set(null)}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-[6px] text-[#c9c7c1] hover:bg-[#45433e] hover:text-white"
            >
              <XIcon size={14} weight="bold" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
