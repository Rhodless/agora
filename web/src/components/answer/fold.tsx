'use client';

import { CaretDownIcon } from '@phosphor-icons/react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/cn';

/** A line that opens on the rest. `className` is for the line. */
export const Fold = ({
  title,
  className,
  children,
  ...p
}: Omit<ComponentProps<'details'>, 'title'> & { title: ReactNode }) => (
  <details
    // A browser that cannot animate to `auto` opens it at once.
    className="[interpolate-size:allow-keywords] details-content:h-0 details-content:overflow-y-clip details-content:transition-[height,content-visibility] details-content:transition-discrete details-content:duration-240 details-content:ease-out motion-reduce:details-content:transition-none open:details-content:h-auto"
    {...p}
  >
    <summary className={cn('flex w-fit items-center gap-2 rounded-[4px]', className)}>
      {title}
      <CaretDownIcon
        size={14}
        weight="bold"
        aria-hidden
        className="shrink-0 text-icon transition-transform duration-140 [details[open]>summary>&]:rotate-180"
      />
    </summary>
    {children}
  </details>
);

/** For a text in the line of a `Fold`: one line, all of it once it is open. */
export const ONE_LINE = 'min-w-0 truncate wrap-anywhere [details[open]>summary_&]:whitespace-normal';
