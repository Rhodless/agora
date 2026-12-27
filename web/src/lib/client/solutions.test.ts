import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Solution } from '../types.ts';
import { patchSolution } from './solutions.ts';

const list = ['a', 'b', 'c', 'd'].map((id, position) => ({ id, position, status: 'proposed' }) as Solution);
const order = (l: Solution[]) =>
  l
    .toSorted((x, y) => x.position - y.position)
    .map((s) => s.id)
    .join('');

test('a solution takes the place of another, both ways, and nobody shares a place', () => {
  assert.equal(order(patchSolution(list, 'a', { position: 2 })), 'bcad');
  assert.equal(order(patchSolution(list, 'd', { position: 1 })), 'adbc');
  assert.equal(new Set(patchSolution(list, 'a', { position: 2 }).map((s) => s.position)).size, 4);
});

test('another change moves nothing', () => {
  const next = patchSolution(list, 'b', { status: 'chosen' });
  assert.deepEqual([order(next), next[1]?.status, next[0]], ['abcd', 'chosen', list[0]]);
});
