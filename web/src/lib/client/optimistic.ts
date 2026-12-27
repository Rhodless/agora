import { hashKey, type QueryClient, type QueryKey } from '@tanstack/react-query';

// A write shown before its answer. The rule for all of them.

/** Writes under way on each resource. */
const writing = new Map<string, number>();

/**
 * Shows a change at once, then sends it. While a write is under way on a resource nobody reads it again: the answer
 * would be older than the screen, and the value just chosen would flip back. When the last write ends, one read brings
 * the truth, and with it the old value of what was refused.
 */
export async function optimistic<R>(
  qc: QueryClient,
  touched: QueryKey[],
  paint: () => void,
  send: () => Promise<R>,
): Promise<R> {
  for (const key of touched) writing.set(hashKey(key), (writing.get(hashKey(key)) ?? 0) + 1);
  try {
    // A read that started before this change would bring the old value back.
    await Promise.all(touched.map((queryKey) => qc.cancelQueries({ queryKey })));
    paint();
    return await send();
  } finally {
    for (const queryKey of touched) {
      const left = writing.get(hashKey(queryKey))! - 1;
      if (left) writing.set(hashKey(queryKey), left);
      else {
        writing.delete(hashKey(queryKey));
        void qc.invalidateQueries({ queryKey });
      }
    }
  }
}

/**
 * Something changed on the server: reads again what is on screen. A resource being written waits for its last write,
 * which reads it anyway.
 */
export const reread = (qc: QueryClient, ...changed: QueryKey[]) =>
  changed.forEach(
    (queryKey) => void qc.invalidateQueries({ queryKey, predicate: ({ queryHash }) => !writing.has(queryHash) }),
  );
