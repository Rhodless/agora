import { hashKey } from '@tanstack/react-query';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { Solution, SolutionPatch } from '../../lib/types.ts';

/** Fields of a solution form: the lists are written one argument per line. Labels: `problem.fields`. */
export const FIELDS = ['title', 'summary', 'pros', 'cons', 'compromise'] as const;
export type FieldKey = (typeof FIELDS)[number];
export type Values = Record<FieldKey, string>;
/** Text being typed, and the values it started from. */
export interface SolutionDraft {
  start: Values;
  v: Values;
}

export const valuesOf = (s?: Solution): Values => ({
  title: s?.title ?? '',
  summary: s?.summary ?? '',
  pros: s?.pros.join('\n') ?? '',
  cons: s?.cons.join('\n') ?? '',
  compromise: s?.compromise ?? '',
});

const toLines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.replace(/^\s*[-*•]\s+/, '').trim())
    .filter(Boolean);

/** What was really changed: sending the rest would erase a colleague's work. */
export function changes({ start, v }: SolutionDraft): SolutionPatch {
  const all = {
    title: v.title.trim(),
    summary: v.summary.trim(),
    pros: toLines(v.pros),
    cons: toLines(v.cons),
    compromise: v.compromise.trim(),
  };
  return Object.fromEntries(Object.entries(all).filter(([k]) => v[k as FieldKey] !== start[k as FieldKey]));
}

/** Fields changed here that a colleague also changed, differently. */
export const clashes = ({ start, v }: SolutionDraft, now: Values) =>
  FIELDS.filter((k) => v[k] !== start[k] && now[k] !== start[k] && now[k].trim() !== v[k].trim());

/** Same page, whatever the order of the keys: the server sorts them. */
export const same = (a: unknown, b: unknown) => hashKey([a]) === hashKey([b]);

const blocksIn = (body: unknown) => (body as { content?: unknown[] } | null)?.content ?? [];

/** The page with the changes of both sides, when they are in different blocks. `null` when they meet in one. */
export function merge(base: unknown, theirs: unknown, mine: unknown): { body: unknown } | null {
  const hashes = (body: unknown) => blocksIn(body).map((block) => hashKey([block]));
  const was = hashes(base);
  /** The blocks of `base` that a side replaced, from the first difference to the last. */
  const changed = (now: string[]) => {
    const most = Math.min(was.length, now.length);
    let from = 0;
    while (from < most && was[from] === now[from]) from++;
    let kept = 0;
    while (kept < most - from && was.at(-1 - kept) === now.at(-1 - kept)) kept++;
    return { from, to: was.length - kept };
  };
  const [a, b] = [changed(hashes(theirs)), changed(hashes(mine))];
  const join = (first: unknown, end: number, second: unknown) => {
    const head = blocksIn(first);
    const content = [...head.slice(0, head.length - (was.length - end)), ...blocksIn(second).slice(end)];
    return { body: content.length ? { type: 'doc', content } : null };
  };
  if (a.to <= b.from) return join(theirs, a.to, mine);
  if (b.to <= a.from) return join(mine, b.to, theirs);
  return null;
}

/**
 * Brings the editor to the server's document, replacing only what differs: the cursor and the undo history stay right.
 */
export function toRemote(state: EditorState, body: unknown): Transaction {
  const { doc, schema } = state;
  const next = body ? schema.nodeFromJSON(body) : schema.topNodeType.createAndFill()!;
  const from = doc.content.findDiffStart(next.content);
  if (from === null) return state.tr;
  let { a, b } = doc.content.findDiffEnd(next.content)!;
  // A repeated text makes the two searches cross.
  const over = from - Math.min(a, b);
  if (over > 0) {
    a += over;
    b += over;
  }
  const tr = state.tr.replace(from, a, next.slice(from, b));
  return tr.doc.eq(next) ? tr : state.tr.replaceWith(0, doc.content.size, next.content);
}
