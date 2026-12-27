'use client';

import { ArrowDownIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { Fragment, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useMe } from '@/lib/client/api';
import { newerRun } from '@/lib/client/messages';
import { cn } from '@/lib/cn';
import { useDates, useT } from '@/lib/i18n';
import type { Message } from '@/lib/types';
import { MessageItem } from './message-item';

/* ---------- Scrolling ---------- */

/**
 * Scrolling area. Stuck to the bottom, it follows what is being written; once scrolled up, it stays still and offers to
 * go back. `children` receives the id of the message to highlight.
 */
export function Scroller({
  messages,
  start = 'bottom',
  focus,
  onFound,
  more = false,
  onOlder,
  className,
  children,
}: {
  messages: Message[];
  start?: 'top' | 'bottom';
  /** Message a link aims at. A new object goes there again, even for the same message. */
  focus?: { id: string } | null;
  onFound?: () => void;
  /** There are older messages left to load. */
  more?: boolean;
  onOlder?: () => void;
  className?: string;
  children: (flash: string | null) => ReactNode;
}) {
  const t = useT('chat');
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stuck = useRef(start === 'bottom');
  /** Opened from its top, a thread offers the latest only once scrolled, or when a message arrives. */
  const quiet = useRef(start === 'top');
  const top = useRef(0);
  const height = useRef(0);
  const [away, setAway] = useState(false);
  const [unseen, setUnseen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);

  // Follows content that grows: tokens, images, unfolded blocks, a taller composer.
  useLayoutEffect(() => {
    const el = box.current!;
    let card: { el: Element; until: number } | null = null;
    const follow = () => {
      const max = el.scrollHeight - el.clientHeight;
      if (stuck.current) {
        const limit =
          card && Date.now() < card.until
            ? el.scrollTop + card.el.getBoundingClientRect().top - el.getBoundingClientRect().top - 12
            : Infinity;
        if (max > limit) stuck.current = false;
        el.scrollTop = Math.min(max, limit);
      } else if (max - el.scrollTop <= 2) stuck.current = true;
      height.current = el.scrollHeight;
      setAway(!quiet.current && max - el.scrollTop > 120);
    };
    // The whole row, with its author, not only the frame of the card.
    const arrive = (e: Event) =>
      void (card = { el: (e.target as Element).closest('[data-message]')!, until: Date.now() + 1000 });
    follow();
    const ro = new ResizeObserver(follow);
    ro.observe(el);
    ro.observe(inner.current!);
    el.addEventListener('agora:arrived', arrive);
    return () => {
      ro.disconnect();
      el.removeEventListener('agora:arrived', arrive);
    };
  }, []);

  const older = () => {
    if (!more || !onOlder) return;
    // The browser's scroll anchoring and ours would add up when the older messages arrive.
    box.current!.style.overflowAnchor = 'none';
    onOlder();
  };

  const onScroll = () => {
    const el = box.current!;
    quiet.current = false;
    const left = el.scrollHeight - el.clientHeight - el.scrollTop;
    if (left <= 2) {
      stuck.current = true;
      setUnseen(false);
    } else if (el.scrollTop < top.current - 1) stuck.current = false;
    top.current = el.scrollTop;
    setAway(left > 120);
    if (el.scrollTop < 400) older();
  };

  // Older messages are added above: their height is made up for, so that what is being read does not move.
  const first = messages[0]?.id;
  const head = useRef({ first, more });
  useLayoutEffect(() => {
    const el = box.current!;
    if (head.current.first === first && head.current.more === more) return;
    head.current = { first, more };
    if (!stuck.current) el.scrollTop += el.scrollHeight - height.current;
    height.current = el.scrollHeight;
    const frame = requestAnimationFrame(() => void (el.style.overflowAnchor = ''));
    return () => cancelAnimationFrame(frame);
  }, [first, more]);

  const last = messages.at(-1);
  const lastAt = useRef(last?.createdAt ?? 0);
  useLayoutEffect(() => {
    if (!last || last.createdAt <= lastAt.current) return;
    lastAt.current = last.createdAt;
    quiet.current = false;
    if (last.id.startsWith('tmp-')) {
      stuck.current = true;
      box.current!.scrollTop = box.current!.scrollHeight;
    } else if (!stuck.current) setUnseen(true);
  }, [last]);

  // Message a link aims at: older pages are loaded until it is found.
  const reached = useRef<{ id: string } | null>(null);
  useLayoutEffect(() => {
    if (!focus || reached.current === focus) return;
    const el = box.current!;
    const row = inner.current!.querySelector(`[data-message="${CSS.escape(focus.id)}"]`);
    if (!row) return older();
    reached.current = focus;
    stuck.current = false;
    const r = row.getBoundingClientRect();
    el.scrollTop += r.top - el.getBoundingClientRect().top - Math.max(24, (el.clientHeight - r.height) / 2);
    setFlash(focus.id);
    onFound?.();
  });
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(null), 1500);
    return () => clearTimeout(timer);
  }, [flash]);

  const onKeyDown = (e: KeyboardEvent) => {
    const row = e.target as HTMLElement;
    if (!row.dataset?.message || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const rows = [...inner.current!.querySelectorAll<HTMLElement>('[data-message]')];
    e.preventDefault();
    rows[rows.indexOf(row) + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
  };

  return (
    <div className="relative min-h-0 flex-1">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only hears what its messages receive. */}
      <div
        ref={box}
        data-scroll
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        // Unfolding a block makes the page grow where one is reading: not the time to run to the bottom.
        onClickCapture={(e) => {
          if ((e.target as Element).closest('[aria-expanded]:not([aria-haspopup])')) stuck.current = false;
        }}
        className="h-full overflow-x-clip overflow-y-auto overscroll-contain"
      >
        <div ref={inner} className={className}>
          {children(flash)}
        </div>
      </div>
      <AnimatePresence>
        {away && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.16 }}
            className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center"
          >
            <button
              type="button"
              onClick={() => {
                stuck.current = true;
                box.current!.scrollTo({
                  top: box.current!.scrollHeight,
                  behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                });
              }}
              className={cn(
                'pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full whitespace-nowrap px-3 text-[13px] font-[550] transition-colors duration-100 pointer-coarse:h-10',
                unseen
                  ? 'bg-blue text-white hover:bg-blue-hover'
                  : 'bg-paper text-ink shadow-[0_0_0_1px_var(--color-line-strong)] hover:bg-hover',
              )}
            >
              <ArrowDownIcon size={14} weight="bold" />
              {unseen ? t('newMessages') : t('backToLatest')}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------- Rows ---------- */

const GROUP_MS = 5 * 60_000;
const dayOf = (t: number) => new Date(t).setHours(0, 0, 0, 0);

/** Groups messages in a row and places the marks: day, new messages, debate round. */
export function Rows({
  messages,
  news = null,
  root,
  inThread = false,
  flash,
  onThread,
}: {
  messages: Message[];
  /** Messages that arrived while away: after `from`, up to and including `to`. */
  news?: { from: number; to: number } | null;
  /** Root of the thread on screen, for its day and the rounds of its debate. */
  root?: Message;
  inThread?: boolean;
  flash: string | null;
  onThread: (id: string | null) => void;
}) {
  const t = useT('chat');
  const dates = useDates();
  const { data: me } = useMe();
  const firstNew =
    me && news && messages.find((m) => m.createdAt > news.from && m.createdAt <= news.to && m.authorId !== me.id)?.id;
  let debate = root?.debate ?? null;
  let round = 0;

  return messages.map((m, i) => {
    const prev = messages[i - 1];
    if (m.kind === 'debate') {
      debate = m.debate;
      round = 0;
    }
    const before = prev ?? root;
    const newDay = before ? dayOf(before.createdAt) !== dayOf(m.createdAt) : !inThread;
    const newRound = m.kind === 'position' && m.round !== null && m.round !== round;
    if (newRound) round = m.round!;
    const compact =
      !!prev &&
      !newDay &&
      m.id !== firstNew &&
      prev.authorId === m.authorId &&
      prev.kind === 'text' &&
      m.kind === 'text' &&
      !prev.deleted &&
      !m.deleted &&
      m.createdAt - prev.createdAt < GROUP_MS;
    return (
      <Fragment key={m.id}>
        {newDay && <Mark>{dates.day(m.createdAt)}</Mark>}
        {m.id === firstNew && <Mark tone="new">{t('newMessages')}</Mark>}
        {newRound && (
          <Mark align="left">
            {round === 1
              ? t('round.positions')
              : round === debate?.rounds
                ? t('round.convergence')
                : t('round.critiques', { round })}
          </Mark>
        )}
        <MessageItem
          m={m}
          compact={compact}
          inThread={inThread}
          flash={flash === m.id}
          settled={debate?.status !== 'running' && debate?.status !== 'synthesizing'}
          newer={newerRun(m, messages)}
          entry={i === messages.length - 1}
          onThread={onThread}
        />
      </Fragment>
    );
  });
}

/** Heading set on a rule. */
export const Mark = ({ children, tone, align }: { children: ReactNode; tone?: 'new'; align?: 'left' }) => (
  <div
    role="separator"
    className={cn(
      'flex items-center gap-3 px-4 pt-4 pb-1 text-[13px] font-semibold',
      tone === 'new' ? 'text-red' : align ? 'text-ink' : 'text-soft',
    )}
  >
    {!align && <span className={cn('h-px flex-1', tone === 'new' ? 'bg-red' : 'bg-line')} />}
    {children}
    <span className={cn('h-px flex-1', tone === 'new' ? 'bg-red' : 'bg-line')} />
  </div>
);
