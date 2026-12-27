'use client';

import { AnimatePresence, motion } from 'motion/react';
import type { ReactNode } from 'react';

/** Unfolds and folds a block of the page. The inner margin leaves room for the focus ring of the fields. */
export const Reveal = ({ open, children }: { open: boolean; children: ReactNode }) => (
  <AnimatePresence initial={false}>
    {open && (
      <motion.div
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: 'auto', opacity: 1 }}
        exit={{ height: 0, opacity: 0 }}
        className="-mx-1 overflow-hidden px-1"
      >
        <div className="py-1">{children}</div>
      </motion.div>
    )}
  </AnimatePresence>
);
