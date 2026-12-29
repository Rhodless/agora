import assert from 'node:assert/strict';
import { test } from 'node:test';
import { curly, headline, shown } from './debate';
import type { Debate, Turn } from './types';

const said = (rest: Partial<Turn>) => headline({ claim: null, against: null, text: '', ...rest } as Turn);

test('a turn is its claim, else its objection, else its first sentence', () => {
  assert.equal(said({ claim: 'Wait.', text: 'Because. More.' }), 'Wait.');
  assert.equal(said({ against: { agentId: 'gpt', quote: null, why: 'It is late.' }, text: 'More.' }), 'It is late.');
  for (const [text, sentence] of [
    ['Costs rose by 3.5% in 2025. Then they fell.', 'Costs rose by 3.5% in 2025.'],
    ['# My answer\n\n- **Wait** for [the report](https://a.b/c.d). Then act.', 'Wait for the report.'],
    ['No full stop\nNext line', 'No full stop'],
    ['', ''],
  ])
    assert.equal(said({ text }), sentence);
});

test('apostrophes are curly, and nothing moves', () => {
  const read = (text: string) => JSON.parse(JSON.stringify({ text }), curly).text;
  assert.equal(read("N'ouvrez pas l'été, don't"), 'N’ouvrez pas l’été, don’t');
  assert.equal(read("'a' + \"b\" the gyms' prices"), "'a' + \"b\" the gyms' prices");
});

test('a decision is about the last result, else the last answer, else the last debate', () => {
  const debate = (kind: Turn['kind'], result: object | null = null) =>
    ({ turns: [{ kind, status: 'done' }], result }) as unknown as Debate;
  const [result, answer, stopped] = [debate('first', {}), debate('answer'), debate('first')];
  assert.equal(shown([result, answer, stopped]), result);
  assert.equal(shown([answer, stopped]), answer);
  assert.equal(shown([stopped]), stopped);
});
