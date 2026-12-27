import { EventEmitter } from 'node:events';
import type { StreamEvent } from '../types.ts';

// ponytail: bus en mémoire, un seul processus. Passer à un pub/sub externe si l'app tourne un jour sur plusieurs instances.
const g = globalThis as unknown as { __agoraBus?: EventEmitter };
const bus = (g.__agoraBus ??= new EventEmitter().setMaxListeners(0));

export const emit = (event: StreamEvent) => void bus.emit('event', event);

export function subscribe(fn: (event: StreamEvent) => void): () => void {
  bus.on('event', fn);
  return () => void bus.off('event', fn);
}
