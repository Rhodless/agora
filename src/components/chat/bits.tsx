'use client';

import { ArrowClockwiseIcon, StopIcon } from '@phosphor-icons/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { useRetryMessage, useStopMessage } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import type { ActorKind } from '@/lib/types';

/** Au doigt, une pastille de 32 px répond sur 40 : la zone déborde de 4 px, soit la moitié de l'écart entre deux pastilles. */
export const TOUCH = 'relative pointer-coarse:after:absolute pointer-coarse:after:-inset-1';

/** Trois points qui respirent, à la fin d'une phrase d'attente. */
export const Dots = () => (
  <span aria-hidden className="ml-1 inline-flex items-center gap-[3px]">
    {[0, 160, 320].map((d) => (
      <span key={d} className="size-1 animate-pulse rounded-full bg-faint" style={{ animationDelay: `${d}ms`, animationDuration: '1.1s' }} />
    ))}
  </span>
);

export function Stop({ id }: { id: string }) {
  const stop = useStopMessage();
  return (
    <Button size="sm" variant="ghost" loading={stop.isPending} onClick={() => stop.mutate(id)}>
      <StopIcon size={14} weight="fill" className="text-soft" />
      Arrêter
    </Button>
  );
}

export function Retry({ id, label }: { id: string; label: string }) {
  const retry = useRetryMessage();
  return (
    <Button size="sm" loading={retry.isPending} onClick={() => retry.mutate(id)}>
      <ArrowClockwiseIcon size={14} weight="bold" />
      {label}
    </Button>
  );
}

/**
 * Temps écoulé depuis `from` : « 12 s », puis « 1 min 05 s ».
 * Au-delà d'une heure, plus que le délai maximal d'un agent, `from` est la date d'avant une relance : on compte depuis l'affichage.
 */
export function Elapsed({ from: date, className }: { from: number; className?: string }) {
  const [shown] = useState(() => Date.now());
  const from = shown - date > 3_600_000 ? shown : date;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - from) / 1000));
  return (
    <span className={cn('text-[13px] text-faint tabular-nums', className)}>
      {s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`}
    </span>
  );
}

export const Avatars = ({ actors }: { actors: { kind: ActorKind; id: string }[] }) => (
  <span className="inline-flex shrink-0 gap-1">
    {actors.map((a) => (
      <ActorAvatar key={a.id} kind={a.kind} id={a.id} size={20} />
    ))}
  </span>
);

/** Encart d'un incident : la raison, et l'action pour repartir. */
export const Notice = ({ tone, children, action }: { tone: 'error' | 'quiet'; children: ReactNode; action?: ReactNode }) => (
  <div
    role={tone === 'error' ? 'alert' : undefined}
    className={cn('mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md px-3 py-2 text-sm', tone === 'error' ? 'bg-red-wash text-tag-red-ink' : 'bg-wash text-soft')}
  >
    <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{children}</span>
    {action}
  </div>
);

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/**
 * Anime la hauteur d'un bloc quand `state` change, puis la rend au contenu.
 * La hauteur de départ vient d'un ResizeObserver : au moment de l'effet, le DOM a déjà sa nouvelle taille.
 */
export function useSmoothHeight<T extends HTMLElement>(state: unknown) {
  const ref = useRef<T>(null);
  const height = useRef<number | null>(null);
  const anim = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const from = height.current;
    if (!el || from === null) return;
    anim.current?.cancel();
    const to = el.offsetHeight;
    if (Math.abs(from - to) < 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.style.overflow = 'clip';
    const a = el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 240, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' });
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

export const MessagesSkeleton = ({ rows = 5 }: { rows?: number }) => (
  <div role="status" aria-label="Chargement des messages" className="flex flex-col gap-5 px-4 py-4">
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
