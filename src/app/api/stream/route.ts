import { cookies } from 'next/headers';
import { hashToken, SESSION_COOKIE } from '@/lib/server/auth';
import { subscribe } from '@/lib/server/bus';
import { get } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import type { StreamEvent } from '@/lib/types';

const BEAT = 20_000;
// Un client qui ne lit plus (téléphone en veille) est coupé au lieu de remplir la mémoire ; il se reconnecte seul.
const MAX_QUEUED = 2000;

// Next attend la fin des connexions avant de sortir : un onglet ouvert bloquerait l'arrêt du serveur.
const g = globalThis as unknown as { __agoraStreams?: Set<() => void> };
function openStreams(): Set<() => void> {
  if (g.__agoraStreams) return g.__agoraStreams;
  const open = (g.__agoraStreams = new Set<() => void>());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => open.forEach((stop) => stop()));
  return open;
}

export const GET = route({}, async ({ req, user }) => {
  const session = hashToken((await cookies()).get(SESSION_COOKIE)?.value ?? '');
  const encoder = new TextEncoder();
  let stop = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const push = (text: string) => {
        if ((controller.desiredSize ?? 0) < -MAX_QUEUED) return stop();
        controller.enqueue(encoder.encode(text));
      };
      const send = (e: StreamEvent) => push(`data: ${JSON.stringify(e)}\n\n`);

      const unsubscribe = subscribe((e) => {
        if (e.type === 'notification' && e.userId !== user.id) return;
        if (e.type === 'typing' && e.userId === user.id) return;
        send(e);
      });
      const beat = setInterval(() => {
        const valid = get(
          `SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.status = 'active'`,
          session,
          Date.now(),
        );
        if (valid) push(': battement\n\n');
        else stop();
      }, BEAT);

      let stopped = false;
      stop = () => {
        if (stopped) return;
        stopped = true;
        openStreams().delete(stop);
        clearInterval(beat);
        unsubscribe();
        // Déjà fermé quand c'est le client qui est parti.
        try {
          controller.close();
        } catch {}
      };
      openStreams().add(stop);
      req.signal.addEventListener('abort', stop);
      send({ type: 'hello' });
      if (req.signal.aborted) stop();
    },
    cancel: () => stop(),
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no',
    },
  });
});
