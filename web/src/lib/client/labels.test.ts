import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Labels } from '../types.ts';
import { patchPriority, patchStatus, STATUS_KINDS } from './labels.ts';

const look = { name: null, color: 'gray', icon: 'dot', count: 0 };
const labels: Labels = {
  statuses: STATUS_KINDS.map((kind, position) => ({ ...look, id: kind, kind, position })),
  priorities: ['high', 'low'].map((id, position) => ({ ...look, id, position, default: id === 'low' })),
};
const ids = (list: { id: string; position: number }[]) => {
  assert.deepEqual(
    list.map((l) => l.position),
    list.map((_, i) => i),
  );
  return list.map((l) => l.id).join(' ');
};

test('a status moves inside its stage, or to the end of another', () => {
  const moved = patchStatus(labels, 'debating', { kind: 'open' });
  assert.equal(ids(moved.statuses), 'open debating to_decide decided dropped');
  assert.equal(
    ids(patchStatus(moved, 'debating', { position: 0 }).statuses),
    'debating open to_decide decided dropped',
  );
  // Never out of it.
  assert.equal(ids(patchStatus(labels, 'open', { position: 4 }).statuses), 'open debating to_decide decided dropped');
  assert.equal(patchStatus(labels, 'open', { name: 'New' }).statuses[0]?.name, 'New');
  assert.equal(patchStatus(labels, 'gone', { name: 'New' }), labels);
});

test('there is one default priority', () => {
  const next = patchPriority(labels, 'high', { default: true, position: 1 });
  assert.equal(ids(next.priorities), 'low high');
  assert.deepEqual(
    next.priorities.map((p) => p.default),
    [false, true],
  );
});
