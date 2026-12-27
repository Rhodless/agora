'use client';

import { useQueryClient } from '@tanstack/react-query';
import { WifiSlashIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { toast } from '@/components/ui/toast';
import { api, applyEvent, keys, useNotifications } from '@/lib/client/api';
import type { StreamEvent, User } from '@/lib/types';

/* ---------- Qui est en train d'écrire ---------- */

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

/** Identifiants des autres personnes en train d'écrire à cet endroit. */
export const useTyping = (problemId: string, threadId: string | null): string[] =>
  useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => typing[place(problemId, threadId)] ?? NONE,
    () => NONE,
  );

const sent = new Map<string, number>();
/** À appeler à chaque frappe : un envoi au plus toutes les 3 s. */
export function sendTyping(problemId: string, threadId: string | null) {
  const key = place(problemId, threadId);
  if (Date.now() - (sent.get(key) ?? 0) < 3000) return;
  sent.set(key, Date.now());
  void api('/typing', { body: { problemId, threadId } }).catch(() => {});
}

/* ---------- Flux ---------- */

let down = false;
/** Serveur injoignable : Next remplacerait l'app par la page d'erreur du navigateur. On reste ici et on le dit. */
export function canNavigate(): boolean {
  if (down) toast.error('Le serveur ne répond pas. Réessayez dans un instant.');
  return !down;
}

export function StreamProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!offline) return;
    down = true;
    // Sur window et en capture : avant les liens de Next.
    const hold = (e: MouseEvent) => {
      if (!(e.target as Element).closest?.('a[href^="/"]') || canNavigate()) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('click', hold, true);
    return () => {
      down = false;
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
      // Un message complet contient déjà les fragments en attente : les appliquer après lui les doublerait.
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
        // Ce qui s'est passé pendant la coupure n'est pas rejoué : on relit tout.
        if (dropped) void qc.invalidateQueries();
        dropped = false;
      };
      source.onmessage = (m) => receive(JSON.parse(m.data) as StreamEvent);
      source.onerror = () => {
        dropped = true;
        lost ||= window.setTimeout(() => setOffline(true), 4000);
        if (source.readyState !== EventSource.CLOSED) return;
        // Refus du serveur : le navigateur abandonne. La lecture de /me renvoie à la connexion si la session a expiré.
        void api('/me').catch(() => {});
        window.clearTimeout(retry);
        retry = window.setTimeout(connect, 3000);
      };
    };
    connect();

    // Le navigateur n'ouvre que 6 connexions par adresse en http : un onglet caché rend la sienne, sinon le septième resterait bloqué.
    // Caché, il ne relit plus que les notifications, pour le compteur de son titre.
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
              Connexion perdue. Nouvelle tentative…
            </motion.p>
          )}
        </AnimatePresence>
      </div>
    </>
  );
}

/** Ajoute « (3) » devant le titre de l'onglet, quelle que soit la page qui l'a écrit. */
function TabTitle() {
  const { data } = useNotifications();
  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  useEffect(() => {
    const apply = () => {
      const bare = document.title.replace(/^\(\d+\) /, '');
      const title = unread ? `(${unread}) ${bare}` : bare;
      if (bare && document.title !== title) document.title = title;
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [unread]);
  return null;
}
