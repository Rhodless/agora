import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ProblemSummary } from '../../lib/types.ts';
import { filterProblems, mergeTags, NOBODY, readParams, sortProblems } from './view.ts';

// node --test src/components/problems/view.test.ts
const p = (id: string, v: Partial<ProblemSummary>) =>
  ({ id, title: id, status: 'ouvert', priority: 'moyenne', tags: [], ownerId: null, createdAt: 0, updatedAt: 0, ...v }) as ProblemSummary;
const ids = (l: ProblemSummary[]) => l.map((x) => x.id).join('');
const list = [
  p('a', { title: 'Zone', priority: 'basse', updatedAt: 3 }),
  p('b', { title: '', priority: 'urgente', updatedAt: 2, tags: ['Sécurité'], ownerId: 'u1' }),
  p('c', { title: 'Élan commercial', status: 'debat', updatedAt: 1, tags: ['prix, offre'] }),
];
const read = (s: string) => readParams(new URLSearchParams(s));

test('filtres', () => {
  assert.equal(ids(filterProblems(list, read('').filters, '')), 'abc');
  assert.equal(ids(filterProblems(list, read('statut=inconnu').filters, '')), 'abc');
  assert.equal(ids(filterProblems(list, read('statut=ouvert&statut=debat&priorite=moyenne').filters, '')), 'c');
  assert.equal(ids(filterProblems(list, read(`responsable=${NOBODY}`).filters, '')), 'ac');
  assert.equal(ids(filterProblems(list, read('etiquette=prix%2C+offre').filters, '')), 'c');
  assert.equal(ids(filterProblems(list, read('').filters, 'ELAN com')), 'c');
  assert.equal(ids(filterProblems(list, read('').filters, 'securite')), 'b');
  const typo = [p('d', { title: 'Refondre l’offre d’œuvres' })];
  assert.equal(ids(filterProblems(typo, read('').filters, "l'offre oeuvres")), 'd');
});

test('tri', () => {
  assert.equal(ids(sortProblems(list, read('').sort)), 'abc');
  assert.equal(ids(sortProblems(list, read('ordre=inverse').sort)), 'cba');
  assert.equal(ids(sortProblems(list, read('tri=priorite').sort)), 'bca');
  // Sans titre toujours en dernier, dans les deux sens.
  assert.equal(ids(sortProblems(list, read('tri=titre').sort)), 'cab');
  assert.equal(ids(sortProblems(list, read('tri=titre&ordre=inverse').sort)), 'acb');
});

test('étiquettes : le brouillon garde ce que les autres ont changé', () => {
  assert.deepEqual(mergeTags(['a', 'b'], ['b', 'c'], ['a', 'b']), ['b', 'c']);
  assert.deepEqual(mergeTags(['a', 'b'], ['b', 'c'], ['a', 'b', 'x']), ['b', 'x', 'c']);
  assert.deepEqual(mergeTags(['a', 'b'], ['a', 'b', 'c'], ['a', 'c']), ['a', 'c']);
});
