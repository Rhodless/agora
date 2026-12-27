import { fold } from '../../lib/fold.ts';
import { PRIORITIES, PROBLEM_STATUSES, type Priority, type ProblemStatus, type ProblemSummary } from '../../lib/types.ts';

// Filtres et tri de la page Problèmes. L'URL en est la seule source : un lien copié rouvre la même liste.

/** Valeur du filtre « responsable » pour un problème sans responsable. */
export const NOBODY = 'personne';

export const SORT_KEYS = ['maj', 'creation', 'priorite', 'titre', 'statut'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface Filters {
  statut: ProblemStatus[];
  priorite: Priority[];
  responsable: string[];
  etiquette: string[];
}
export type FilterKey = keyof Filters;
export const FILTER_KEYS: FilterKey[] = ['statut', 'priorite', 'responsable', 'etiquette'];

export interface Sort {
  key: SortKey;
  reverse: boolean;
}

export { fold };

/** Lit l'URL en écartant les valeurs inconnues : une vieille adresse ne doit pas vider la liste. */
export function readParams(p: Pick<URLSearchParams, 'get' | 'getAll'>): { filters: Filters; sort: Sort } {
  const tri = p.get('tri') as SortKey;
  return {
    filters: {
      statut: PROBLEM_STATUSES.filter((s) => p.getAll('statut').includes(s)),
      priorite: PRIORITIES.filter((s) => p.getAll('priorite').includes(s)),
      responsable: [...new Set(p.getAll('responsable'))],
      etiquette: [...new Set(p.getAll('etiquette'))],
    },
    sort: { key: SORT_KEYS.includes(tri) ? tri : 'maj', reverse: p.get('ordre') === 'inverse' },
  };
}

/** Plusieurs valeurs d'un même filtre s'additionnent ; deux filtres différents se croisent. */
export function filterProblems(list: ProblemSummary[], f: Filters, q: string): ProblemSummary[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const ok = (values: string[], v: string[]) => !values.length || v.some((x) => values.includes(x));
  return list.filter((p) => {
    if (!ok(f.statut, [p.status]) || !ok(f.priorite, [p.priority]) || !ok(f.responsable, [p.ownerId ?? NOBODY]) || !ok(f.etiquette, p.tags)) return false;
    const text = fold(`${p.title} ${p.tags.join(' ')}`);
    return words.every((w) => text.includes(w));
  });
}

const COMPARE: Record<SortKey, (a: ProblemSummary, b: ProblemSummary) => number> = {
  maj: (a, b) => b.updatedAt - a.updatedAt,
  creation: (a, b) => b.createdAt - a.createdAt,
  priorite: (a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority),
  titre: (a, b) => a.title.localeCompare(b.title, 'fr', { numeric: true, sensitivity: 'base' }),
  statut: (a, b) => PROBLEM_STATUSES.indexOf(a.status) - PROBLEM_STATUSES.indexOf(b.status),
};

export const sortProblems = (list: ProblemSummary[], { key, reverse }: Sort): ProblemSummary[] =>
  list.toSorted((a, b) => (key === 'titre' && !a.title !== !b.title ? (a.title ? -1 : 1) : (reverse ? -1 : 1) * COMPARE[key](a, b) || COMPARE.maj(a, b)));

/** Étiquettes modifiées dans un sélecteur resté ouvert : `draft` est parti de `base`, et ce que les autres ont changé depuis dans `now` est gardé. */
export const mergeTags = (base: string[], draft: string[], now: string[]): string[] => [
  ...now.filter((t) => draft.includes(t) || !base.includes(t)),
  ...draft.filter((t) => !base.includes(t) && !now.includes(t)),
];
