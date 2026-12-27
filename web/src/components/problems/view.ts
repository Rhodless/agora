import { fold } from '../../lib/fold.ts';
import type { ProblemSummary } from '../../lib/types.ts';

// Filters and sort of the Problems page. The URL is their only source: a copied link opens the same list.

/** Value of the owner filter for a problem without an owner. */
export const NOBODY = 'nobody';

export const SORT_KEYS = ['updated', 'created', 'priority', 'title', 'status'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface Filters {
  /** Ids. */
  status: string[];
  priority: string[];
  owner: string[];
  tag: string[];
}
export type FilterKey = keyof Filters;
export const FILTER_KEYS: FilterKey[] = ['status', 'priority', 'owner', 'tag'];

export interface Sort {
  key: SortKey;
  reverse: boolean;
}

/** Statuses and priorities of the workspace, in its order: what `useLabels` gives. */
export interface Order {
  ready: boolean;
  statuses: { id: string }[];
  priorities: { id: string }[];
}

/** Reads the URL and drops unknown values: an old address must not empty the list. */
export function readParams(
  p: Pick<URLSearchParams, 'get' | 'getAll'>,
  { ready, statuses, priorities }: Order,
): { filters: Filters; sort: Sort } {
  // Until the lists are there, nobody can tell what is unknown.
  const known = (list: { id: string }[], asked: string[]) =>
    ready ? list.map((l) => l.id).filter((id) => asked.includes(id)) : [...new Set(asked)];
  const key = p.get('sort') as SortKey;
  return {
    filters: {
      status: known(statuses, p.getAll('status')),
      priority: known(priorities, p.getAll('priority')),
      owner: [...new Set(p.getAll('owner'))],
      tag: [...new Set(p.getAll('tag'))],
    },
    sort: { key: SORT_KEYS.includes(key) ? key : 'updated', reverse: p.get('order') === 'reverse' },
  };
}

/** Several values of one filter add up; two different filters intersect. */
export function filterProblems(list: ProblemSummary[], f: Filters, q: string): ProblemSummary[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  const ok = (values: string[], v: string[]) => !values.length || v.some((x) => values.includes(x));
  return list.filter((p) => {
    if (
      !ok(f.status, [p.status]) ||
      !ok(f.priority, [p.priority]) ||
      !ok(f.owner, [p.ownerId ?? NOBODY]) ||
      !ok(f.tag, p.tags)
    )
      return false;
    const text = fold(`${p.title} ${p.tags.join(' ')}`);
    return words.every((w) => text.includes(w));
  });
}

/** Filters and sort of the list as last seen in this tab: a page of a problem leads back to them. */
let seen = '';
export const keepList = (query: string) => void (seen = query);
export const listHref = () => `/${seen}`;

type Compare = (a: ProblemSummary, b: ProblemSummary) => number;
const newest: Compare = (a, b) => b.updatedAt - a.updatedAt;
const COMPARE: Record<Exclude<SortKey, 'title' | 'priority' | 'status'>, Compare> = {
  updated: newest,
  created: (a, b) => b.createdAt - a.createdAt,
};
/** By place in a list of the workspace. */
function byPlace(list: { id: string }[], key: 'priority' | 'status'): Compare {
  const place = new Map(list.map((l, i) => [l.id, i]));
  return (a, b) => (place.get(a[key]) ?? list.length) - (place.get(b[key]) ?? list.length);
}

/** `locale` decides the alphabet when sorting by title. Untitled problems stay last in both directions. */
export function sortProblems(
  list: ProblemSummary[],
  { key, reverse }: Sort,
  locale: string,
  order: Order,
): ProblemSummary[] {
  const titles = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const compare: Compare =
    key === 'title'
      ? (a, b) => titles.compare(a.title, b.title)
      : key === 'priority' || key === 'status'
        ? byPlace(key === 'status' ? order.statuses : order.priorities, key)
        : COMPARE[key];
  return list.toSorted((a, b) =>
    key === 'title' && !a.title !== !b.title ? (a.title ? -1 : 1) : (reverse ? -1 : 1) * compare(a, b) || newest(a, b),
  );
}

/**
 * The list to show. A problem in `held` keeps the place it had as that older copy, even if a filter would now leave it
 * out.
 */
export function arrange(
  list: ProblemSummary[],
  held: ReadonlyMap<string, ProblemSummary>,
  filters: Filters,
  q: string,
  sort: Sort,
  locale: string,
  order: Order,
): ProblemSummary[] {
  const now = new Map(list.map((p) => [p.id, p]));
  return sortProblems(
    filterProblems(
      list.map((p) => held.get(p.id) ?? p),
      filters,
      q,
    ),
    sort,
    locale,
    order,
  ).map((p) => now.get(p.id)!);
}
