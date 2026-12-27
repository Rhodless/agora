import type { Debate, Turn } from './types';

/** It is still going on: somebody speaks, or the result is being written. */
export const isRunning = (d: Debate) => d.status === 'running' || d.status === 'concluding';

/**
 * For `JSON.parse`. Models and keyboards write straight apostrophes, which look wrong in large type. The length stays the
 * same: a piece of text still goes where it belongs.
 */
export const curly = (_: string, value: unknown) =>
  typeof value === 'string' ? value.replace(/(?<=\p{L})'(?=\p{L})/gu, '’') : value;

/** A turn in one sentence: what it claims, or what it objects. A model that forgot to say it gets its first sentence. */
export function headline(t: Turn): string {
  const said = t.claim ?? t.against?.why;
  if (said) return said;
  // Read as plain text: without the marks of Markdown, nor a title that is not a sentence.
  const lines = t.text.split('\n').filter((l) => l.trim() && !l.startsWith('#'));
  const first = (lines[0] ?? '')
    .replace(/^\s*([-*>]|\d+\.)\s+/, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '');
  return first.match(/^.*?[.!?…](?=\s|$)/)?.[0] ?? first;
}
