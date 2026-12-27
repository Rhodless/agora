import { CaretDownIcon } from '@phosphor-icons/react';
import type { ComponentProps, ReactNode } from 'react';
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
    <h1 className="heading text-balance">{title}</h1>
    {children && <p className="max-w-md text-balance text-soft">{children}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);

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
