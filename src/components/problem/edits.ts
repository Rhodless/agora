import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { SolutionInput } from '../../lib/client/api.ts';
import type { Solution } from '../../lib/types.ts';

/** Champs d'un formulaire de solution : les listes s'y écrivent un argument par ligne. */
export interface Values {
  title: string;
  summary: string;
  pros: string;
  cons: string;
  compromise: string;
}
/** Saisie en cours, et les valeurs dont elle est partie. */
export interface SolutionDraft {
  start: Values;
  v: Values;
}

export const FIELDS: Record<keyof Values, string> = { title: 'Titre', summary: 'Résumé', pros: 'Pour', cons: 'Contre', compromise: 'Compromis' };

export const valuesOf = (s?: Solution): Values => ({
  title: s?.title ?? '',
  summary: s?.summary ?? '',
  pros: s?.pros.join('\n') ?? '',
  cons: s?.cons.join('\n') ?? '',
  compromise: s?.compromise ?? '',
});

const toLines = (text: string) => text.split('\n').map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean);

/** Ce que l'on a vraiment changé : renvoyer le reste effacerait le travail d'un collègue. */
export function changes({ start, v }: SolutionDraft): SolutionInput {
  const all = { title: v.title.trim(), summary: v.summary.trim(), pros: toLines(v.pros), cons: toLines(v.cons), compromise: v.compromise.trim() };
  return Object.fromEntries(Object.entries(all).filter(([k]) => v[k as keyof Values] !== start[k as keyof Values]));
}

/** Champs que l'on a changés et qu'un collègue a changés aussi, autrement. */
export const clashes = ({ start, v }: SolutionDraft, now: Values) =>
  (Object.keys(FIELDS) as (keyof Values)[]).filter((k) => v[k] !== start[k] && now[k] !== start[k] && now[k].trim() !== v[k].trim());

/** Amène l'éditeur au document du serveur en ne remplaçant que ce qui diffère : le curseur et l'annulation restent justes. */
export function toRemote(state: EditorState, body: unknown): Transaction {
  const { doc, schema } = state;
  const next = body ? schema.nodeFromJSON(body) : schema.topNodeType.createAndFill()!;
  const from = doc.content.findDiffStart(next.content);
  if (from === null) return state.tr;
  let { a, b } = doc.content.findDiffEnd(next.content)!;
  // Un texte répété fait se croiser les deux recherches.
  const over = from - Math.min(a, b);
  if (over > 0) {
    a += over;
    b += over;
  }
  const tr = state.tr.replace(from, a, next.slice(from, b));
  return tr.doc.eq(next) ? tr : state.tr.replaceWith(0, doc.content.size, next.content);
}
