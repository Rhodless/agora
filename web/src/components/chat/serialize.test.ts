import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toMarkdown } from './serialize';

const text = (t: string, ...marks: string[]) => ({ type: 'text', text: t, marks: marks.map((type) => ({ type })) });
const line = (...content: object[]) => ({ type: 'paragraph', content });
const item = (t: string) => ({ type: 'listItem', content: [line(text(t))] });
const written = (...content: object[]) => toMarkdown({ type: 'doc', content });

test('what is written reads the same once sent', () => {
  assert.equal(written(line(text('Close on '), text('Mondays', 'bold'), text('.'))), 'Close on **Mondays**.');
  assert.equal(written(line(text('One')), line(), line(text('Two'))), 'One\n\nTwo');
  assert.equal(
    written(line(text('Why:')), { type: 'bulletList', content: [item('rest'), item('rent')] }),
    'Why:\n- rest\n- rent',
  );
  assert.equal(written(line(text('2 * 3 and a_b'))), '2 * 3 and a_b');
  assert.equal(written(line(text('*not bold*'))), '\\*not bold\\*');
  assert.equal(written(line()), '');
});

test('a model that is mentioned is written with its id', () => {
  const claude = { type: 'mention', attrs: { id: 'a-1', label: 'Claude' } };
  assert.equal(written(line(claude, text(' and the mornings?'))), '<@a-1> and the mornings?');
});
