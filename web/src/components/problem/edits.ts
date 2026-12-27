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

const toLines = (text: string) => text.split('\n').map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean);

/** What was really changed: sending the rest would erase a colleague's work. */
export function changes({ start, v }: SolutionDraft): SolutionPatch {
  const all = { title: v.title.trim(), summary: v.summary.trim(), pros: toLines(v.pros), cons: toLines(v.cons), compromise: v.compromise.trim() };
  return Object.fromEntries(Object.entries(all).filter(([k]) => v[k as FieldKey] !== start[k as FieldKey]));
}

/** Fields changed here that a colleague also changed, differently. */
export const clashes = ({ start, v }: SolutionDraft, now: Values) =>
  FIELDS.filter((k) => v[k] !== start[k] && now[k] !== start[k] && now[k].trim() !== v[k].trim());

/** Brings the editor to the server's document, replacing only what differs: the cursor and the undo history stay right. */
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
