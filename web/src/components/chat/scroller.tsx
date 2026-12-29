'use client';

import { ArrowDownIcon } from '@phosphor-icons/react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';

/**
 * A list that scrolls. At the bottom, it follows what is being written; once scrolled up, it stays still and offers to
 * go back. Another `id` means that something was added by the person: it goes to the bottom. `anchor`: the element to
 * begin at, by its id, when it appears.
 */
export function Scroller({
  id,
  start = 'bottom',
  anchor,
  className,
  children,
}: {
  id: string | number;
  start?: 'top' | 'bottom';
  anchor?: string;
  className?: string;
  children: ReactNode;
}) {
  const t = useT('chat');
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stuck = useRef(start === 'bottom');
  const top = useRef(0);
  const [away, setAway] = useState(false);

  // Follows content that grows: what is written, unfolded blocks, a taller composer.
  useLayoutEffect(() => {
    const el = box.current!;
    const follow = () => {
      if (stuck.current) el.scrollTop = el.scrollHeight;
    };
    follow();
    const grows = new ResizeObserver(follow);
    grows.observe(el);
    grows.observe(inner.current!);
    return () => grows.disconnect();
  }, []);

  const known = useRef(id);
  useLayoutEffect(() => {
    if (known.current === id) return;
    known.current = id;
    stuck.current = true;
    box.current!.scrollTop = box.current!.scrollHeight;
  }, [id]);

  useLayoutEffect(() => {
    const target = anchor && document.getElementById(anchor);
    if (!target) return;
    const el = box.current!;
    stuck.current = false;
    el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top - 12;
  }, [anchor]);

  const onScroll = () => {
    const el = box.current!;
    const left = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (left <= 2) stuck.current = true;
    else if (el.scrollTop < top.current - 1) stuck.current = false;
    top.current = el.scrollTop;
    setAway(left > 160 && !stuck.current && start === 'bottom');
  };
  const down = () => {
    stuck.current = true;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.current!.scrollTo({ top: box.current!.scrollHeight, behavior: calm ? 'auto' : 'smooth' });
  };

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={box}
        onScroll={onScroll}
        // Unfolding a block makes the page grow where one is reading: not the time to run to the bottom.
        onClickCapture={(e) => {
          if ((e.target as Element).closest('[aria-expanded]')) stuck.current = false;
        }}
        className="h-full overflow-x-clip overflow-y-auto overscroll-contain"
      >
        <div ref={inner} className={className}>
          {children}
        </div>
      </div>
      {away && !anchor && (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex animate-fade justify-center">
          <button
            type="button"
            onClick={down}
            className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full bg-paper px-3 text-[13px] font-[550] whitespace-nowrap shadow-[0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover pointer-coarse:h-10"
          >
            <ArrowDownIcon size={14} weight="bold" />
            {t('backToLatest')}
          </button>
        </div>
      )}
    </div>
  );
}
