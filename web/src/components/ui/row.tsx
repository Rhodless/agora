'use client';

import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

const CLOSED = { height: 0, opacity: 0 };

/** A line of a list, inside `<AnimatePresence initial={false}>`: it opens when it comes and closes when it goes. */
export const Row = ({ className, children }: { className?: string; children: ReactNode }) => (
  <motion.li
    initial={CLOSED}
    animate={{ height: 'auto', opacity: 1 }}
    exit={CLOSED}
    transition={{ duration: 0.2 }}
    tabIndex={-1} // Takes the focus of a button that leaves it: lib/client/focus.ts.
    className={cn('overflow-hidden', className)}
  >
    {children}
  </motion.li>
);
