import { fold } from '../../lib/fold.ts';
import {
  PRIORITIES,
  PROBLEM_STATUSES,
  type Priority,
  type ProblemStatus,
  type ProblemSummary,
} from '../../lib/types.ts';

// Filters and sort of the Problems page. The URL is their only source: a copied link opens the same list.

/** Value of the owner filter for a problem without an owner. */
export const NOBODY = 'nobody';

export const SORT_KEYS = ['updated', 'created', 'priority', 'title', 'status'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface Filters {
  status: ProblemStatus[];
  priority: Priority[];
  owner: string[];
  tag: string[];
}
export type FilterKey = keyof Filters;
export const FILTER_KEYS: FilterKey[] = ['status', 'priority', 'owner', 'tag'];

export interface Sort {
  key: SortKey;
  reverse: boolean;
}

/** Reads the URL and drops unknown values: an old address must not empty the list. */
export function readParams(p: Pick<URLSearchParams, 'get' | 'getAll'>): { filters: Filters; sort: Sort } {
  const key = p.get('sort') as SortKey;
  return {
    filters: {
      status: PROBLEM_STATUSES.filter((s) => p.getAll('status').includes(s)),
      priority: PRIORITIES.filter((s) => p.getAll('priority').includes(s)),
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
const COMPARE: Record<Exclude<SortKey, 'title'>, Compare> = {
  updated: newest,
  created: (a, b) => b.createdAt - a.createdAt,
  priority: (a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority),
  status: (a, b) => PROBLEM_STATUSES.indexOf(a.status) - PROBLEM_STATUSES.indexOf(b.status),
};

/** `locale` decides the alphabet when sorting by title. Untitled problems stay last in both directions. */
export function sortProblems(list: ProblemSummary[], { key, reverse }: Sort, locale: string): ProblemSummary[] {
  const titles = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const compare: Compare = key === 'title' ? (a, b) => titles.compare(a.title, b.title) : COMPARE[key];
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
  ).map((p) => now.get(p.id)!);
}
