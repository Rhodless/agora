'use client';

import { ArrowClockwiseIcon, StopIcon } from '@phosphor-icons/react';
import { createContext, type ReactNode, use, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useFormatter } from 'use-intl';
import { Button } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Tip } from '@/components/ui/overlay';
import { useDirectory, useRetryMessage, useStopMessage } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import type { Actor } from '@/lib/types';

/**
 * The conversation of an archived problem: it can be read, searched and copied. What would write in it is not offered.
 */
export const ReadOnly = createContext(false);

/** Three breathing dots, at the end of a waiting sentence. */
export const Dots = () => (
  <span aria-hidden className="ml-1 inline-flex items-center gap-[3px]">
    {[0, 160, 320].map((d) => (
      <span
        key={d}
        className="size-1 animate-pulse rounded-full bg-faint"
        style={{ animationDelay: `${d}ms`, animationDuration: '1.1s' }}
      />
    ))}
  </span>
);

export function Stop({ id }: { id: string }) {
  const t = useT('chat');
  const stop = useStopMessage();
  return (
    <Button size="sm" variant="ghost" loading={stop.isPending} onClick={() => stop.mutate(id)}>
      <StopIcon size={14} weight="fill" className="text-soft" />
      {t('stop')}
    </Button>
  );
}

export function Retry({ id, label }: { id: string; label: string }) {
  const retry = useRetryMessage();
  if (use(ReadOnly)) return null;
  return (
    <Button size="sm" loading={retry.isPending} onClick={() => retry.mutate(id)}>
      <ArrowClockwiseIcon size={14} weight="bold" />
      {label}
    </Button>
  );
}

/**
 * Time since `from`: "12 s", then "1 min 05 s".
 * Past an hour, longer than any agent may take, `from` is the date before a retry: we count from when it showed.
 */
export function Elapsed({ from: date, className }: { from: number; className?: string }) {
  const t = useT('chat');
  const [shown] = useState(() => Date.now());
  const from = shown - date > 3_600_000 ? shown : date;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return (
    <span className={cn('text-[13px] whitespace-nowrap text-faint tabular-nums', className)}>
      {s < 60
        ? t('elapsedSeconds', { s })
        : t('elapsedMinutes', { m: Math.floor(s / 60), s: String(s % 60).padStart(2, '0') })}
    </span>
  );
}

/** Up to six marks, then a count. Two agents can share a mark: their names are one hover away, and read aloud. */
export function Avatars({ actors }: { actors: Actor[] }) {
  const { name } = useDirectory();
  const format = useFormatter();
  if (!actors.length) return null;
  const names = format.list(actors.map((a) => name(a.id)));
  const few = actors.length > 6 ? actors.slice(0, 5) : actors;
  return (
    <Tip side="top" label={names}>
      <span role="img" aria-label={names} className="inline-flex shrink-0 items-center gap-1">
        {few.map((a) => (
          <ActorAvatar key={a.id} kind={a.kind} id={a.id} size={20} />
        ))}
        {few.length < actors.length && (
          <span className="pl-0.5 text-[13px] text-soft tabular-nums">+{actors.length - few.length}</span>
        )}
      </span>
    </Tip>
  );
}

/** What went wrong, and the action to start again. */
export const Notice = ({
  tone,
  children,
  action,
}: {
  tone: 'error' | 'quiet';
  children: ReactNode;
  action?: ReactNode;
}) => (
  <div
    role={tone === 'error' ? 'alert' : undefined}
    className={cn(
      'mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3 py-2 text-sm',
      tone === 'error' ? 'bg-red-wash text-tag-red-ink' : 'bg-wash text-soft',
    )}
  >
    {/* A long sentence takes the whole width, and the button goes under it. */}
    <span className="min-w-0 flex-auto [overflow-wrap:anywhere]">{children}</span>
    {action}
  </div>
);

/**
 * Animates the height of a block when `state` changes, then gives it back to the content.
 * The starting height comes from a ResizeObserver: when the effect runs, the DOM already has its new size.
 */
export function useSmoothHeight<T extends HTMLElement>(state: unknown) {
  const ref = useRef<T>(null);
  const height = useRef<number | null>(null);
  const anim = useRef<Animation | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `state` is what changes the height.
  useLayoutEffect(() => {
    const el = ref.current;
    const from = height.current;
    if (!el || from === null) return;
    anim.current?.cancel();
    const to = el.offsetHeight;
    if (Math.abs(from - to) < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.style.overflow = 'clip';
    const a = el.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: 240,
      easing: `cubic-bezier(${EASE})`,
    });
    a.onfinish = () => void (el.style.overflow = '');
    anim.current = a;
  }, [state]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => void (height.current = el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return ref;
}

export function MessagesSkeleton({ rows = 5 }: { rows?: number }) {
  const t = useT('chat');
  return (
    <div role="status" aria-label={t('loading')} className="flex animate-late flex-col gap-5 px-4 py-4">
      {['w-4/5', 'w-3/5', 'w-11/12', 'w-2/5', 'w-3/4', 'w-1/2'].slice(0, rows).map((w, i) => (
        <div key={w} className="flex gap-2.5">
          <Skeleton className="size-9 shrink-0" />
          <div className="min-w-0 flex-1 space-y-2 pt-0.5">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className={cn('h-3.5', w)} />
            {i % 2 === 0 && <Skeleton className="h-3.5 w-1/2" />}
          </div>
        </div>
      ))}
    </div>
  );
}
