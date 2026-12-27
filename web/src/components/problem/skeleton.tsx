'use client';

import { Skeleton } from '@/components/ui/display';
import { useT } from '@/lib/i18n';
import { COLUMN } from './layout';

/** The text of a page, as high as an empty one. */
export const TextLines = () => (
  <div className="h-[88px] space-y-3 pt-1">
    <Skeleton className="w-full" />
    <Skeleton className="w-3/5" />
  </div>
);

/** The texts of a page whose title and properties are already known. */
export const TextSkeleton = ({ solutions = 2 }: { solutions?: number }) => {
  const t = useT('problem');
  return (
    <div role="status" aria-label={t('loading')} className="animate-late">
      <div className="mt-10">
        <TextLines />
      </div>
      <div className="mt-14 flex h-11 items-center justify-between pb-3">
        <Skeleton className="h-7 w-32" />
        <Skeleton className="h-7 w-32" />
      </div>
      {Array.from({ length: Math.min(solutions, 3) }, (_, i) => (
        <div key={i} className="space-y-3 border-t border-line py-4">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="w-32" />
          <Skeleton className="w-full" />
          <Skeleton className="w-2/3" />
        </div>
      ))}
    </div>
  );
};

/** A page nothing is known about yet: opened by its address. Without an icon, like every new problem. */
export const ProblemSkeleton = () => (
  <div className={COLUMN}>
    <div className="animate-late">
      <Skeleton className="mt-8 h-[38px] w-3/4 sm:h-[46px]" />
      <div className="mt-4">
        {['w-20', 'w-16', 'w-28', 'w-36', 'w-40'].map((w) => (
          <div key={w} className="flex h-8 items-center pointer-coarse:h-10">
            <span className="w-[clamp(7.5rem,25%,10rem)] shrink-0">
              <Skeleton className="w-20" />
            </span>
            <Skeleton className={w} />
          </div>
        ))}
      </div>
    </div>
    <TextSkeleton />
  </div>
);
