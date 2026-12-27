import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StatusKind } from '../../lib/types.ts';
import { heirOf, isOrder, nameToSave, placeOf, rankOf, rowsOf, step } from './labels-rules.ts';

const statuses: { id: string; kind: StatusKind }[] = [
  { id: 'new', kind: 'open' },
  { id: 'later', kind: 'open' },
  { id: 'done', kind: 'decided' },
];
const rows = rowsOf(statuses);

test('a status moved past a stage enters it', () => {
  assert.equal(rows.join(' '), 'stage:open new later stage:debating stage:to_decide stage:decided done stage:dropped');
  assert.deepEqual(placeOf(rows, 'later'), { kind: 'open', position: 1 });
  assert.deepEqual(rankOf(rows, 'later'), { position: 2, total: 2 });
  assert.deepEqual(rankOf(rows, 'done'), { position: 1, total: 1 });
  assert.deepEqual(rankOf(['high', 'low'], 'high'), { position: 1, total: 2 });
  const down = step(rows, 'later', 1)!;
  assert.deepEqual(placeOf(down, 'later'), { kind: 'debating', position: 1 });
  assert.deepEqual(placeOf(step(rows, 'done', 1)!, 'done'), { kind: 'dropped', position: 2 });
  assert.deepEqual(placeOf(step(rows, 'later', -1)!, 'later'), { kind: 'open', position: 0 });
});

test('nothing leaves the list', () => {
  assert.equal(step(rows, 'new', -1), null);
  assert.equal(step(step(rows, 'done', 1)!, 'done', 1), null);
  assert.equal(step(rows, 'gone', 1), null);
  assert.equal(isOrder(['new', ...rows.filter((r) => r !== 'new')]), false);
  // Priorities, which have no stage.
  assert.equal(step(['high', 'low'], 'high', -1), null);
  assert.deepEqual(placeOf(step(['high', 'low'], 'high', 1)!, 'high'), { position: 1 });
});

test('problems go to a neighbour, of the same stage first', () => {
  assert.equal(heirOf(statuses, 'later')?.id, 'new');
  assert.equal(heirOf(statuses, 'done')?.id, 'later');
  assert.equal(heirOf([{ id: 'only' }], 'only'), undefined);
});

test('a built-in name comes back when the field is emptied', () => {
  assert.equal(nameToSave(' Idea ', null, 'Open'), 'Idea');
  assert.equal(nameToSave('', 'Idea', 'Open'), null);
  assert.equal(nameToSave('Open', 'Idea', 'Open'), null);
  assert.equal(nameToSave('Open', null, 'Open'), undefined);
  assert.equal(nameToSave('  ', 'Idea', null), undefined);
  assert.equal(nameToSave('Idea', 'Idea', null), undefined);
});
