'use client';

import { notifyManager, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, use, useEffect, useState } from 'react';
import { curly } from '../debate';
import type { Event } from '../types';
import { receive, rereadAll, rereadMe } from './api';

const Offline = createContext(false);
/** True when the server no longer answers. It turns false by itself, once everything on screen is being read again. */
export const useOffline = () => use(Offline);

/** Keeps what the app has read up to date, as long as the tab is visible. */
export function Live({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let source: EventSource | undefined;
    let retry = 0;
    let lost = 0;
    let frame = 0;
    let queue: Event[] = [];

    // Models write together, thirty pieces a second each: the screen is drawn once for all of them, in their order.
    const flush = () => {
      const events = queue;
      queue = [];
      frame = 0;
      notifyManager.batch(() => events.forEach((e) => receive(qc, e)));
    };
    const connect = () => {
      const stream = new EventSource('/api/stream');
      source = stream;
      stream.onopen = () => {
        window.clearTimeout(lost);
        lost = 0;
        setOffline(false);
        // Nobody will repeat what happened before this moment.
        rereadAll(qc);
      };
      stream.onmessage = ({ data }) => {
        queue.push(JSON.parse(data, curly) as Event);
        frame ||= window.setTimeout(flush, 16);
      };
      stream.onerror = () => {
        lost ||= window.setTimeout(() => setOffline(true), 2000);
        // The server also ends the stream of a session that is over: the sign-in page then comes back.
        rereadMe(qc);
        // The browser tries again by itself, unless the server refused.
        if (stream.readyState === EventSource.CLOSED) retry = window.setTimeout(connect, 2000);
      };
    };
    const disconnect = () => {
      source?.close();
      window.clearTimeout(retry);
      window.clearTimeout(lost);
      window.clearTimeout(frame);
      lost = 0;
      flush();
    };
    // A browser opens six connections to one address, all tabs together. A hidden tab gives its own back.
    const watch = () => (document.hidden ? disconnect() : connect());
    if (!document.hidden) connect();
    document.addEventListener('visibilitychange', watch);
    return () => {
      document.removeEventListener('visibilitychange', watch);
      disconnect();
    };
  }, [qc]);

  return <Offline value={offline}>{children}</Offline>;
}
