import assert from 'node:assert/strict';
import { test } from 'node:test';
import { headline } from './debate';
import type { Turn } from './types';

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
