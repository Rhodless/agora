'use client';

import { Skeleton } from '@/components/ui/display';
import { useT } from '@/lib/i18n';

/** Reading column: 720 px of text, margins included. Shared with the loaded page so that nothing moves. */
export const COLUMN = 'mx-auto w-full max-w-[816px] px-5 pt-14 pb-32 sm:px-12';

export type View = 'page' | 'split' | 'chat';
/** View asked by the address. A link to a message opens the chat, unless the address asks for the page. */
export function viewOf(params: Pick<URLSearchParams, 'get'>, wide: boolean): View {
  const asked = params.get('view');
  if (asked === 'page' || asked === 'chat') return asked;
  if (wide) return 'split';
  return params.get('thread') || params.get('message') ? 'chat' : 'page';
}

export function ProblemSkeleton() {
  const t = useT('problem');
  return (
    <div role="status" aria-label={t('loading')} className={COLUMN}>
      <Skeleton className="mt-3 size-[60px] rounded-lg" />
      <Skeleton className="mt-5 h-[38px] w-3/4 sm:h-[46px]" />
      <div className="mt-4">
        {['w-20', 'w-16', 'w-28', 'w-36', 'w-40'].map((w) => (
          <div key={w} className="flex h-8 items-center pointer-coarse:h-10">
            <span className="w-32 shrink-0 sm:w-40">
              <Skeleton className="w-20" />
            </span>
            <Skeleton className={w} />
          </div>
        ))}
      </div>
      <div className="mt-8 h-[88px] space-y-3 pt-1">
        <Skeleton className="w-full" />
        <Skeleton className="w-3/5" />
      </div>
      <div className="mt-14 flex h-10 items-center justify-between pb-3">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-7 w-40" />
      </div>
      {[0, 1].map((i) => (
        <div key={i} className="space-y-3 border-t border-line py-4">
          <Skeleton className="h-5 w-1/2" />
          <Skeleton className="w-32" />
          <Skeleton className="w-full" />
          <Skeleton className="w-2/3" />
        </div>
      ))}
    </div>
  );
}
