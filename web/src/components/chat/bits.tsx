'use client';

import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Avatar } from '@/components/ui/display';
import { Tip } from '@/components/ui/overlay';
import { useNames, useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';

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

/** The marks of some models. Their names are one hover away, and read aloud. */
export function Avatars({ ids }: { ids: string[] }) {
  const who = useWho();
  const names = useNames()(ids);
  return (
    <Tip side="top" label={names}>
      <span role="img" aria-label={names} className="inline-flex shrink-0 items-center gap-1">
        {ids.map((id) => (
          <Avatar key={id} of={who(id).vendor} size={20} />
        ))}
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
      easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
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
