'use client';

import { CheckCircleIcon, WarningCircleIcon, XIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { DismissableLayer } from 'radix-ui/internal';
import { useSyncExternalStore } from 'react';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { HIT } from './controls';

interface Toast {
  id: number;
  tone: 'ok' | 'error';
  text: string;
  timer: number;
  action?: { label: string; onClick: () => void };
}

let list: Toast[] = [];
let next = 1;
const subs = new Set<() => void>();
const set = (l: Toast[]) => {
  list = l;
  subs.forEach((f) => f());
};
const close = (id: number) => set(list.filter((t) => t.id !== id));
const push = (t: Omit<Toast, 'id' | 'timer'>) => {
  // The same message again keeps its line and starts over, instead of piling up.
  const same = list.find((x) => x.text === t.text);
  window.clearTimeout(same?.timer);
  const id = same?.id ?? next++;
  const line = { ...t, id, timer: window.setTimeout(() => close(id), t.tone === 'error' ? 7000 : 4000) };
  set(same ? list.map((x) => (x === same ? line : x)) : [...list, line].slice(-3));
};

export const toast = {
  ok: (text: string, action?: Toast['action']) => push({ tone: 'ok', text, action }),
  error: (text: string) => push({ tone: 'error', text }),
};

const EMPTY: Toast[] = [];
export function Toaster() {
  const t = useT('common');
  const items = useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => list,
    () => EMPTY,
  );
  return (
    // Branch: a click on a toast is not a click outside, so the open dialog or menu stays.
    // High enough to cover neither the message field nor the button that goes back to the last message.
    <DismissableLayer.Branch aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-40 z-[70] flex flex-col items-center gap-2 px-3">
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <motion.div
            key={item.id}
            layout="position"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 0.8, 0.24, 1] }}
            className="pointer-events-auto flex max-w-md items-center gap-2 rounded-lg bg-ink py-2 pr-2 pl-3 text-sm text-white shadow-dialog"
          >
            {item.tone === 'ok' ? <CheckCircleIcon size={18} weight="fill" className="shrink-0 text-[#7fd0a2]" /> : <WarningCircleIcon size={18} weight="fill" className="shrink-0 text-[#ff9a92]" />}
            <span className="min-w-0 wrap-anywhere">{item.text}</span>
            {item.action && (
              <button type="button" className={cn(HIT, 'shrink-0 rounded px-1.5 py-0.5 font-semibold text-[#8cc4fa] hover:bg-[#45433e]')} onClick={() => (item.action!.onClick(), close(item.id))}>
                {item.action.label}
              </button>
            )}
            <button type="button" aria-label={t('close')} onClick={() => close(item.id)} className={cn(HIT, 'inline-flex size-6 shrink-0 items-center justify-center rounded text-[#c9c7c1] hover:bg-[#45433e] hover:text-white')}>
              <XIcon size={12} weight="bold" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </DismissableLayer.Branch>
  );
}
