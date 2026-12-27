import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Debate, Turn } from '@/lib/types';
import { column, shown } from './column';

const turn = (agentId: string, kind: Turn['kind'], rest: Partial<Turn> = {}) =>
  ({ agentId, kind, status: 'done', against: null, ...rest }) as Turn;
const against = (agentId: string) => ({ against: { agentId, quote: null, why: 'It breaks.' } });

test('an objection is shown to the one who receives it, and never lost', () => {
  const toGpt = turn('claude', 'attack', against('gpt'));
  const toNobody = turn('gpt', 'attack');
  const cut = turn('muse', 'attack', { ...against('claude'), status: 'error' });
  const turns = [turn('claude', 'first'), toGpt, toNobody, cut];
  assert.deepEqual(column(turns, 'attack', 'claude'), [cut]);
  assert.deepEqual(column(turns, 'attack', 'gpt'), [toGpt, toNobody]);
  // Muse failed: its own column says so.
  assert.deepEqual(column(turns, 'attack', 'muse'), [cut]);
  assert.equal(column(turns, 'first', 'claude').length, 1);
});

test('the page is about the last result, else the last answer, else the last debate', () => {
  const result = { turns: [], result: {} } as unknown as Debate;
  const answer = { turns: [turn('claude', 'answer')], result: null } as unknown as Debate;
  const stopped = { turns: [turn('claude', 'first')], result: null } as unknown as Debate;
  assert.equal(shown([result, answer, stopped]), result);
  assert.equal(shown([answer, stopped]), answer);
  assert.equal(shown([stopped]), stopped);
});
