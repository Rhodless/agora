'use client';

import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';

/** Déplie et replie un bloc dans la page. La marge intérieure laisse la place à l'anneau de focus des champs. */
export const Reveal = ({ open, children }: { open: boolean; children: ReactNode }) => (
  <AnimatePresence initial={false}>
    {open && (
      <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="-mx-1 overflow-hidden px-1">
        <div className="py-1">{children}</div>
      </motion.div>
    )}
  </AnimatePresence>
);
