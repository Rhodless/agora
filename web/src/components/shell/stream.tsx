'use client';

import { useQueryClient } from '@tanstack/react-query';
import { WifiSlashIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from '@/components/ui/toast';
import { api, applyEvent, keys, useNotifications } from '@/lib/client/api';
import { noteText, useT } from '@/lib/i18n';
import { setGuard } from '@/lib/router';
import type { Event as StreamEvent, User } from '@/lib/types';

/* ---------- Who is typing ---------- */

const NONE: string[] = [];
let typing: Record<string, string[]> = {};
const subs = new Set<() => void>();
const expiry = new Map<string, number>();
const place = (problemId: string, threadId: string | null) => `${problemId}/${threadId ?? ''}`;

function setTyping(key: string, userId: string, on: boolean) {
  const id = `${key}/${userId}`;
  window.clearTimeout(expiry.get(id));
  if (on) expiry.set(id, window.setTimeout(() => setTyping(key, userId, false), 5000));
  else expiry.delete(id);
  const list = typing[key] ?? NONE;
  if (list.includes(userId) === on) return;
  typing = { ...typing, [key]: on ? [...list, userId] : list.filter((u) => u !== userId) };
  subs.forEach((f) => f());
}

/** Ids of the other people typing in this place. */
export const useTyping = (problemId: string, threadId: string | null): string[] =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => typing[place(problemId, threadId)] ?? NONE,
    () => NONE,
  );

const sent = new Map<string, number>();
/** To call at every keystroke: sends at most once every 3 s. */
export function sendTyping(problemId: string, threadId: string | null) {
  const key = place(problemId, threadId);
  if (Date.now() - (sent.get(key) ?? 0) < 3000) return;
  sent.set(key, Date.now());
  void api('/typing', { body: { problemId, threadId } }).catch(() => {});
}

/* ---------- Live events ---------- */

let down = false;
/** With the server away, another page would only show errors: stay here and say so. */
export function canNavigate(): boolean {
  if (down) toast.error(noteText({ code: 'unreachable', params: {} }));
  return !down;
}

export function StreamProvider({ children }: { children: ReactNode }) {
  const t = useT('shell');
  const qc = useQueryClient();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!offline) return;
    down = true;
    setGuard(canNavigate);
    // On window, in the capture phase: before the link's own handler, and for the plain links of a message too.
    const hold = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.('a[href^="/"]') || canNavigate()) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('click', hold, true);
    return () => {
      down = false;
      setGuard(() => true);
      window.removeEventListener('click', hold, true);
    };
  }, [offline]);

  useEffect(() => {
    let source: EventSource;
    let retry = 0;
    let lost = 0;
    let frame = 0;
    let dropped = false;
    let nap = 0;
    let poll = 0;
    let asleep = false;
    const deltas = new Map<string, Extract<StreamEvent, { type: 'delta' }>>();
    const me = () => qc.getQueryData<User>(keys.me)?.id;

    const flush = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      deltas.forEach((d) => applyEvent(qc, d, me()));
      deltas.clear();
    };

    const receive = (e: StreamEvent) => {
      if (e.type === 'delta') {
        const d = deltas.get(e.id);
        if (d) d.text += e.text;
        else deltas.set(e.id, { ...e });
        frame ||= requestAnimationFrame(flush);
        return;
      }
      // A full message already holds the pending fragments: applied after it, they would show twice.
      flush();
      if (e.type === 'typing') {
        if (e.userId !== me()) setTyping(place(e.problemId, e.threadId), e.userId, true);
        return;
      }
      if (e.type === 'message' && e.message.authorKind === 'user') setTyping(place(e.message.problemId, e.message.threadId), e.message.authorId, false);
      applyEvent(qc, e, me());
    };

    const connect = () => {
      source = new EventSource('/api/stream');
      source.onopen = () => {
        window.clearTimeout(lost);
        lost = 0;
        setOffline(false);
        // What happened while disconnected is not replayed: read everything again.
        if (dropped) void qc.invalidateQueries();
        dropped = false;
      };
      source.onmessage = (m) => receive(JSON.parse(m.data) as StreamEvent);
      source.onerror = () => {
        dropped = true;
        lost ||= window.setTimeout(() => setOffline(true), 4000);
        if (source.readyState !== EventSource.CLOSED) return;
        // Refused by the server: the browser gives up. Reading the account sends to the sign-in page if the session ended.
        void qc.invalidateQueries({ queryKey: keys.me });
        window.clearTimeout(retry);
        retry = window.setTimeout(connect, 3000);
      };
    };
    connect();

    // Over http a browser opens 6 connections per address: a hidden tab gives its own back, or the seventh would hang.
    // Hidden, it only reads the notifications, for the count in its title.
    const onVisibility = () => {
      window.clearTimeout(nap);
      if (document.hidden) {
        nap = window.setTimeout(() => {
          asleep = true;
          dropped = true;
          window.clearTimeout(retry);
          flush();
          source.close();
          poll = window.setInterval(() => void qc.invalidateQueries({ queryKey: keys.notifications }), 30_000);
        }, 5000);
      } else if (asleep) {
        asleep = false;
        window.clearInterval(poll);
        connect();
      }
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(nap);
      window.clearInterval(poll);
      source.close();
      window.clearTimeout(retry);
      window.clearTimeout(lost);
      cancelAnimationFrame(frame);
    };
  }, [qc]);

  return (
    <>
      {children}
      <TabTitle />
      <div role="status" className="pointer-events-none fixed inset-x-0 top-2 z-[65] flex justify-center px-3">
        <AnimatePresence>
          {offline && (
            <motion.p
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex h-8 items-center gap-2 rounded-md bg-tag-yellow px-3 text-[13px] font-[550] text-tag-yellow-ink"
            >
              <WifiSlashIcon size={14} weight="bold" />
              {t('offline')}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

/** Puts "(3)" before the title of the tab, whichever page wrote it, and reads the title of a new page aloud, as a browser does. */
function TabTitle() {
  const { data } = useNotifications();
  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  const at = useRef(location.pathname);
  const [arrived, setArrived] = useState('');
  useEffect(() => {
    const apply = () => {
      const bare = document.title.replace(/^\(\d+\) /, '');
      const title = unread ? `(${unread}) ${bare}` : bare;
      if (bare && document.title !== title) document.title = title;
      if (at.current === location.pathname) return;
      at.current = location.pathname;
      setArrived(bare);
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [unread]);
  return <p role="status" className="sr-only">{arrived}</p>;
}
