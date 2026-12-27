import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Debate, Turn } from '../../lib/types';
import { enter, listen, move, type Place, rounds, stay, thinking } from './queue';

const turn = (id: string, rest: Partial<Turn> = {}): Turn => {
  const [agentId, round] = id.split(':') as [string, string];
  const empty = { claim: null, against: null, dropped: [], text: '', error: null, endedAt: null };
  return { id, agentId, round: Number(round), kind: 'first', status: 'pending', ...empty, ...rest } as Turn;
};
const writing = (id: string) => turn(id, { status: 'writing', claim: 'I would wait until the end of March.' });
const done = (id: string, endedAt = 1) => ({ ...writing(id), status: 'done' as const, text: 'Because.', endedAt });
const failed = (id: string) => turn(id, { status: 'error', error: { code: 'agent_limited', params: {} }, endedAt: 1 });
const debate = (turns: Turn[], rest: Partial<Debate> = {}): Debate =>
  ({ status: 'running', agentIds: ['a', 'b', 'c'], rounds: 3, round: 1, turns, result: null, ...rest }) as Debate;

/** What a person sees who does not touch anything, `steps` times. */
const seen = (p: Place, d: Debate, steps = 9) => {
  const ids = [p.voices[p.at]];
  for (let q = p; steps-- && stay(q, d) !== null; ids.push(q.voices[q.at])) q = move(q, q.at + 1);
  return ids;
};

test('the first to speak takes the stage, whatever the slow ones do', () => {
  const start = enter(debate([turn('a:1'), turn('b:1'), turn('c:1')]));
  assert.deepEqual(start, { voices: [], at: 0, held: false });
  const d = debate([turn('a:1'), writing('b:1'), turn('c:1')]);
  const p = listen(start, d);
  assert.equal(p.voices[p.at], 'b:1');
  assert.deepEqual(
    thinking(p, d).map((t) => t.id),
    ['a:1', 'c:1'],
  );
  assert.equal(listen(p, d), p, 'nothing new: the same object');
});

test('a voice leaves sooner when another one waits, and the stage never looks frozen', () => {
  const slow = debate([writing('b:1'), turn('a:1')]);
  const p = enter(slow);
  const both = debate([writing('b:1'), writing('a:1')]);
  assert.equal(stay(p, slow), 2 * stay(listen(p, both), both)!);
  // They have all spoken, and write their text or the result: the stage ends up saying so.
  assert.equal(stay(move(listen(p, both), 1), both), stay(p, slow));
});

test('very fast models wait for their turn: nobody is skipped, nor heard before the round before', () => {
  const d = debate([done('a:1', 3), done('b:1', 2), done('a:2', 5), done('b:2', 4)], { status: 'done' });
  const p = listen(enter(debate([turn('a:1'), turn('b:1')])), d);
  assert.deepEqual(seen(p, d), ['b:1', 'a:1', 'b:2', 'a:2', undefined]);
});

test('an order once heard never changes', () => {
  const p = listen(enter(debate([])), debate([writing('a:1')]));
  const d = debate([done('a:1', 9), done('b:1', 5)]);
  assert.deepEqual(listen(p, d).voices, ['a:1', 'b:1']);
});

test('a model that fails says so, and the next rounds have one place less', () => {
  const d = debate([done('a:1', 1), failed('b:1'), done('c:1', 2), writing('a:2'), turn('c:2')], { round: 2 });
  const p = enter(d);
  assert.deepEqual(p.voices, ['a:1', 'b:1', 'c:1', 'a:2']);
  assert.deepEqual(
    rounds(p, d).map((r) => r.places.length),
    [3, 2, 2],
  );
});

test('stopped: what was said stays, silence takes no place, and the end comes after the last voice', () => {
  const silent = turn('c:1', { status: 'stopped', endedAt: 2 });
  const d = debate([done('a:1'), { ...writing('b:1'), status: 'stopped', endedAt: 2 }, silent], { status: 'stopped' });
  const p = enter(d);
  assert.deepEqual(seen(p, d), ['a:1', 'b:1', undefined]);
  assert.deepEqual(
    rounds(p, d).map((r) => r.places.length),
    [2],
  );
});

test('joining late starts at the voice being written, or with those who think', () => {
  const past = [done('a:1', 1), done('b:1', 2)];
  const p = enter(debate([...past, turn('a:2'), writing('b:2')], { round: 2 }));
  assert.equal(p.voices[p.at], 'b:2');
  assert.equal(enter(debate([...past, turn('a:2'), turn('b:2')], { round: 2 })).at, 2);
  assert.equal(enter(debate(past, { status: 'concluding' })).at, 2);
  assert.equal(enter(debate(past, { status: 'done' })).at, 0, 'played again: from the first one');
});

test('held, nothing moves by itself; past the last voice the stage follows again', () => {
  const d = debate([done('a:1', 1), done('b:1', 2), turn('c:1')]);
  const back = move(enter(d), 0, true);
  assert.equal(stay(back, d), null);
  const more = listen(back, debate([...d.turns.slice(0, 2), writing('c:1')]));
  assert.deepEqual([more.at, more.held, more.voices.length], [0, true, 3]);
  assert.deepEqual([move(more, 1).held, move(more, 9)], [true, { ...more, at: 3, held: false }]);
  assert.equal(move(more, -1).at, 0);
});

test('two to five models, two to five rounds: every place is there from the start', () => {
  for (const n of [2, 3, 4, 5])
    for (const total of [2, 3, 5]) {
      const agentIds = ['a', 'b', 'c', 'd', 'e'].slice(0, n);
      const line = rounds(enter(debate([])), debate([], { agentIds, rounds: total }));
      assert.deepEqual(
        line.map((r) => r.kind),
        ['first', ...Array(total - 2).fill('attack'), 'last_word'],
      );
      assert.ok(line.every((r) => r.places.length === n && !r.places[0]));
    }
});
