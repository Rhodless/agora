import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Debate, Event, Question, QuestionSummary, Turn } from '../types';
import { after } from './events';

const turn = (id: string, rest: Partial<Turn> = {}): Turn => ({
  ...{ id, debateId: 'd', questionId: 'q', agentId: 'claude', round: 1, kind: 'first', status: 'pending', claim: null },
  ...{ against: null, dropped: [], text: '', error: null, createdAt: 1, endedAt: null },
  ...rest,
});
const debate = (id: string, turns: Turn[] = []): Debate => ({
  ...{
    id,
    questionId: 'q',
    text: '',
    agentIds: ['claude', 'gpt'],
    skipped: [],
    rounds: 3,
    round: 1,
    status: 'running',
  },
  ...{ askedBy: null, stoppedBy: null },
  ...{ turns, result: null, error: null, createdAt: 1, endedAt: null },
});
const summary: QuestionSummary = {
  ...{ id: 'q', number: 12, title: 'Raise the price?', state: 'debating', answer: null, decision: null },
  ...{ askedBy: null, createdAt: 1, updatedAt: 5, deletedAt: null, deletedBy: null },
};
const open = (...debates: Debate[]): Question => ({
  ...summary,
  context: '',
  decisionFrom: null,
  decidedAt: null,
  decidedBy: null,
  debates,
});
const delta = (at: number, text: string): Event => ({
  ...{ type: 'delta', turnId: 't', debateId: 'd', questionId: 'q', at, text },
});
const all = (q: Question, ...events: Event[]) => events.reduce<Question | null>((q, e) => q && after(q, e), q);
const textOf = (q: Question | null) => q?.debates[0]?.turns[0]?.text;

test('the pieces of a turn add up, whatever is repeated or late', () => {
  const start = open(debate('d', [turn('t')]));
  const written = all(start, delta(0, 'Raise '), delta(6, 'it in '), delta(12, 'March'));
  assert.equal(textOf(written), 'Raise it in March');
  assert.equal(written?.debates[0]?.turns[0]?.status, 'writing');
  assert.equal(all(written!, delta(6, 'it in ')), written, 'already there');
  assert.equal(textOf(all(written!, delta(12, 'March, not June'))), 'Raise it in March, not June', 'half there');
});

test('a missing piece waits for the whole turn', () => {
  const start = open(debate('d', [turn('t', { text: 'Raise ' })]));
  assert.equal(all(start, delta(12, 'March')), start);
  const saved = turn('t', { text: 'Raise it in March', status: 'writing', claim: 'In March' });
  const caught = all(start, delta(12, 'March'), { type: 'turn', turn: saved }, delta(17, '.'));
  assert.equal(textOf(caught), 'Raise it in March.');
});

test('a turn takes its place in its debate, and an unknown debate has to be read', () => {
  const start = open(debate('d', [turn('t')]));
  const said = all(start, { type: 'turn', turn: turn('t', { status: 'done' }) }, { type: 'turn', turn: turn('u') });
  assert.deepEqual(
    said?.debates[0]?.turns.map((t) => [t.id, t.status]),
    [
      ['t', 'done'],
      ['u', 'pending'],
    ],
  );
  assert.equal(all(start, { type: 'turn', turn: turn('v', { debateId: 'later' }) }), null);
  const again = all(start, { type: 'debate', debate: debate('later') });
  assert.deepEqual(
    again?.debates.map((d) => d.id),
    ['d', 'later'],
  );
});

test('a newer summary says that the rest has to be read, an older one says nothing', () => {
  const start = open();
  const told = (rest: Partial<QuestionSummary>): Event => ({ type: 'question', question: { ...summary, ...rest } });
  assert.equal(all(start, told({ updatedAt: 6, decision: 'Wait' })), null);
  assert.equal(all(start, told({ updatedAt: 4, title: 'Before' })), start);
  assert.equal(all(start, told({ deletedAt: 9 }))?.deletedAt, 9, 'deleting does not change the date');
});

test('what happens to another question changes nothing', () => {
  const start = open(debate('d', [turn('t')]));
  const other = { questionId: 'other', debateId: 'x' };
  const events: Event[] = [
    { type: 'question', question: { ...summary, id: 'other', updatedAt: 9 } },
    { type: 'debate', debate: { ...debate('x'), questionId: 'other' } },
    { type: 'turn', turn: turn('t', other) },
    { type: 'delta', turnId: 't', ...other, at: 0, text: 'Hello' },
    { type: 'agents' },
  ];
  for (const e of events) assert.equal(after(start, e), start, e.type);
});
