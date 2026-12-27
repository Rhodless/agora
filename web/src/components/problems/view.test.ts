import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProblemSummary } from '../../lib/types.ts';
import { arrange, filterProblems, NOBODY, readParams, sortProblems } from './view.ts';

const p = (id: string, v: Partial<ProblemSummary>) =>
  ({
    id,
    title: id,
    status: 'open',
    priority: 'medium',
    tags: [],
    ownerId: null,
    createdAt: 0,
    updatedAt: 0,
    ...v,
  }) as ProblemSummary;
const ids = (l: ProblemSummary[]) => l.map((x) => x.id).join('');
const list = [
  p('a', { title: 'Zone', priority: 'low', updatedAt: 3 }),
  p('b', { title: '', priority: 'urgent', updatedAt: 2, tags: ['Sécurité'], ownerId: 'u1' }),
  p('c', { title: 'Élan commercial', status: 'debating', updatedAt: 1, tags: ['price, offer'] }),
];
const read = (s: string) => readParams(new URLSearchParams(s));

test('filters', () => {
  assert.equal(ids(filterProblems(list, read('').filters, '')), 'abc');
  assert.equal(ids(filterProblems(list, read('status=unknown').filters, '')), 'abc');
  assert.equal(ids(filterProblems(list, read('status=open&status=debating&priority=medium').filters, '')), 'c');
  assert.equal(ids(filterProblems(list, read(`owner=${NOBODY}`).filters, '')), 'ac');
  assert.equal(ids(filterProblems(list, read('tag=price%2C+offer').filters, '')), 'c');
  assert.equal(ids(filterProblems(list, read('').filters, 'ELAN com')), 'c');
  assert.equal(ids(filterProblems(list, read('').filters, 'securite')), 'b');
  const typo = [p('d', { title: 'Refondre l’offre d’œuvres' })];
  assert.equal(ids(filterProblems(typo, read('').filters, "l'offre oeuvres")), 'd');
});

test('sort', () => {
  const sorted = (s: string) => ids(sortProblems(list, read(s).sort, 'en'));
  assert.equal(sorted(''), 'abc');
  assert.equal(sorted('order=reverse'), 'cba');
  assert.equal(sorted('sort=priority'), 'bca');
  // Untitled always last, in both directions.
  assert.equal(sorted('sort=title'), 'cab');
  assert.equal(sorted('sort=title&order=reverse'), 'acb');
});

test('an edited problem keeps its place while it is held', () => {
  const { filters, sort } = read('status=open');
  const held = list.slice(1, 2);
  const edited = list.map((x) => (x.id === 'b' ? { ...x, status: 'decided' as const, updatedAt: 9 } : x));
  const show = (kept: ProblemSummary[], f = filters) =>
    arrange(edited, new Map(kept.map((x) => [x.id, x])), f, '', sort, 'en');
  assert.equal(ids(show(held)), 'ab');
  // In its old place, with its new values.
  assert.equal(show(held)[1]?.status, 'decided');
  assert.equal(ids(show([])), 'a');
  assert.equal(ids(show([], read('').filters)), 'bac');
});
