import { headline, isRunning } from '../../lib/debate';
import type { Debate, Move, Turn } from '../../lib/types';

// Models speak all at once, faster or slower than people read. The stage shows one voice at a time, in the order they
// spoke. Nothing here draws or looks at the clock.

export interface Place {
  /** The turns that have spoken, in that order: ids. It only ever grows. */
  voices: string[];
  /** The voice on the stage. Past the last one: nobody, the stage says who is thinking. */
  at: number;
  /** The person holds it: nothing moves by itself. */
  held: boolean;
}

/** It has its sentence, which comes whole before the text, or it is over and there is something to say about it. */
const hasSpoken = (t: Turn) => !!(t.claim ?? t.against) || (t.endedAt !== null && !!(t.text || t.error));

/** Adds those who have just spoken. The same object when nobody has. */
export function listen(p: Place, d: Debate): Place {
  const end = (t: Turn) => t.endedAt ?? Number.POSITIVE_INFINITY;
  const fresh = d.turns
    .filter((t) => hasSpoken(t) && !p.voices.includes(t.id))
    .sort((a, b) => a.round - b.round || (end(a) < end(b) ? -1 : end(a) > end(b) ? 1 : 0));
  return fresh.length ? { ...p, voices: [...p.voices, ...fresh.map((t) => t.id)] } : p;
}

/** Where to begin: at the voice being written now, or at the first one when the debate is played again. */
export function enter(d: Debate): Place {
  const p = listen({ voices: [], at: 0, held: false }, d);
  if (!isRunning(d)) return p;
  const now = p.voices.findIndex((id) => d.turns.find((t) => t.id === id)?.status === 'writing');
  return { ...p, at: now < 0 ? p.voices.length : now };
}

/** Goes to a voice. Past the last one there is nothing to hold: the stage follows the debate again. */
export function move(p: Place, to: number, held = p.held): Place {
  const at = Math.max(0, Math.min(to, p.voices.length));
  return { ...p, at, held: held && at < p.voices.length };
}

/** Those who have not said anything yet in this round. */
export const thinking = (p: Place, d: Debate) => d.turns.filter((t) => t.endedAt === null && !p.voices.includes(t.id));

/** The time to read a voice, in milliseconds, with what it answers and what it gives up. */
export function readingTime(t: Turn): number {
  const read = [headline(t), t.against?.quote, ...t.dropped.flatMap((d) => [d.what, d.because])].join(' ');
  return Math.min(2200 + 115 * read.split(/\s+/).length, 7000);
}

/** How long the voice on the stage stays before the next place takes over. `null`: until something happens. */
export function stay(p: Place, d: Debate): number | null {
  const voice = d.turns.find((t) => t.id === p.voices[p.at]);
  if (!voice || p.held) return null;
  if (p.at < p.voices.length - 1 || d.status !== 'running') return readingTime(voice);
  // Nobody else has spoken: it may stay longer, but the person should know who is thinking.
  return thinking(p, d).length ? 2 * readingTime(voice) : null;
}

/** The bottom line: every round, its voices in their order, then as many empty places as there are models to hear. */
export function rounds(p: Place, d: Debate): { kind: Move; places: (Turn | null)[] }[] {
  const all = Array.from({ length: d.rounds }, (_, i) => {
    const round = i + 1;
    const said = p.voices.flatMap((id) => d.turns.find((t) => t.id === id && t.round === round) ?? []);
    const left = d.turns.filter((t) => t.round < round && t.status === 'error').length;
    const missing = isRunning(d) ? Math.max(0, d.agentIds.length - left - said.length) : 0;
    const kind: Move =
      d.agentIds.length === 1 ? 'answer' : round === 1 ? 'first' : round === d.rounds ? 'last_word' : 'attack';
    return { kind, places: [...said, ...Array<null>(missing).fill(null)] };
  });
  return all.filter((r) => r.places.length);
}
