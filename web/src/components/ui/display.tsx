import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import type { Vendor } from '@/lib/types';

/** The mark of the company behind a model, from public/agents. Always beside its name: a screen reader skips it. */
export const Mark = ({ vendor, size = 20, className }: { vendor: Vendor; size?: number; className?: string }) => (
  <img
    src={`/agents/${vendor}.svg`}
    alt=""
    width={size}
    height={size}
    className={cn('shrink-0 object-contain', className)}
    style={{ width: size, height: size }}
  />
);

/** A line of what is coming. Give it the height and the width of the text it stands for. */
export const Skeleton = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn('skeleton block h-5', className)} />
);

/** Nothing to show: why, and the action to begin. It fills the page. */
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-24 text-center">
    <h1 className="text-[22px] font-semibold text-balance">{title}</h1>
    {children && <p className="max-w-md text-balance text-soft">{children}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
