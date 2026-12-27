'use client';

import { WifiSlashIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { createContext, type ReactNode, use, useEffect, useRef, useState, useSyncExternalStore } from 'react';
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
  if (on)
    expiry.set(
      id,
      window.setTimeout(() => setTyping(key, userId, false), 5000),
    );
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
const unreachable = () => noteText({ code: 'unreachable', params: {} });
function canNavigate(): boolean {
  if (down) toast.error(unreachable());
  return !down;
}

const Offline = createContext(false);

export function StreamProvider({ children }: { children: ReactNode }) {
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
      toast.forget(unreachable());
      setGuard(() => true);
      window.removeEventListener('click', hold, true);
    };
  }, [offline]);

  useEffect(() => {
    let source: EventSource | undefined;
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
      if (e.type === 'message' && e.message.authorKind === 'user')
        setTyping(place(e.message.problemId, e.message.threadId), e.message.authorId, false);
      applyEvent(qc, e, me());
    };

    const connect = () => {
      const live = new EventSource('/api/stream');
      source = live;
      live.onopen = () => {
        window.clearTimeout(lost);
        lost = 0;
        setOffline(false);
        // What happened while disconnected is not replayed: read everything again. The first time, what was read just
        // before the connection is only marked: it is read again when a view opens on it.
        void qc.invalidateQueries({ refetchType: dropped ? 'active' : 'none' });
        dropped = false;
      };
      live.onmessage = (m) => receive(JSON.parse(m.data) as StreamEvent);
      live.onerror = () => {
        dropped = true;
        lost ||= window.setTimeout(() => setOffline(true), 4000);
        if (live.readyState !== EventSource.CLOSED) return;
        // Refused by the server: the browser gives up. Reading the account sends to the sign-in page if the session
        // ended.
        void qc.invalidateQueries({ queryKey: keys.me });
        window.clearTimeout(retry);
        retry = window.setTimeout(connect, 3000);
      };
    };
    // Over http a browser opens 6 connections per address: a hidden tab gives its own back, or the seventh would hang.
    // Hidden, it only reads the notifications, for the count in its title.
    const sleep = () => {
      asleep = true;
      dropped = true;
      window.clearTimeout(retry);
      flush();
      source?.close();
      poll = window.setInterval(() => void qc.invalidateQueries({ queryKey: keys.notifications }), 30_000);
    };
    const onVisibility = () => {
      window.clearTimeout(nap);
      if (document.hidden) nap = window.setTimeout(sleep, 5000);
      else if (asleep) {
        asleep = false;
        window.clearInterval(poll);
        connect();
      }
    };
    // Opened in the background, it takes no connection at all.
    if (document.hidden) sleep();
    else connect();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(nap);
      window.clearInterval(poll);
      source?.close();
      window.clearTimeout(retry);
      window.clearTimeout(lost);
      cancelAnimationFrame(frame);
    };
  }, [qc]);

  return (
    <Offline value={offline}>
      {children}
      <TabTitle />
    </Offline>
  );
}

/** Above the page, which gives it the room: it covers neither a title nor a button. */
export function OfflineBar() {
  const t = useT('shell');
  const offline = use(Offline);
  return (
    <div role="status" className="shrink-0">
      <AnimatePresence initial={false}>
        {offline && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: 32 }}
            exit={{ height: 0 }}
            className="overflow-hidden bg-tag-yellow text-[13px] font-[550] text-tag-yellow-ink"
          >
            <p className="flex h-8 items-center justify-center gap-2 px-3">
              <WifiSlashIcon size={14} weight="bold" className="shrink-0" />
              <span className="truncate">{t('offline')}</span>
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/**
 * Puts "(3)" before the title of the tab, whichever page wrote it, and reads the title of a new page aloud, as a
 * browser does.
 */
function TabTitle() {
  const { data } = useNotifications();
  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  const at = useRef(location.pathname);
  const [arrived, setArrived] = useState('');
  useEffect(() => {
    const bare = () => document.title.replace(/^\(\d+\) /, '');
    const count = () => {
      const title = unread ? `(${unread}) ${bare()}` : bare();
      if (bare() && document.title !== title) document.title = title;
      watch.takeRecords(); // Our own change is not the title of a new page.
    };
    // A page writes its title once it knows it: until then, the one in place still belongs to the page before.
    const watch = new MutationObserver(() => {
      count();
      if (at.current === location.pathname) return;
      at.current = location.pathname;
      setArrived(bare());
    });
    count();
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [unread]);
  return (
    <p role="status" className="sr-only">
      {arrived}
    </p>
  );
}
