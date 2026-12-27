import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Draft } from '../../lib/types.ts';
import { pageWhile, stateOf, titleOf } from './draft-state.ts';

const draft = (v: Partial<Draft>) => ({ status: 'done', text: '', ...v }) as Draft;
const page = { type: 'doc', content: [] };

test('the text of the agent holds the page until it is on it', () => {
  assert.equal(stateOf({ draft: null, body: null }).live, false);
  assert.equal(stateOf({ draft: draft({ status: 'writing' }), body: null }).live, true);
  assert.equal(stateOf({ draft: draft({ status: 'writing', text: 'So far' }), body: page }).live, true);
  assert.equal(stateOf({ draft: draft({}), body: page }).live, false);
  // Cut in the middle: what was written stays on screen. Over the text of someone else, it does not.
  assert.equal(stateOf({ draft: draft({ status: 'stopped', text: 'So far' }), body: null }).live, true);
  assert.equal(stateOf({ draft: draft({ text: 'Too late' }), body: page }).live, false);
  assert.equal(stateOf({ draft: draft({ text: 'Too late' }), body: page }).left, true);
});

test('the title of the agent shows before it is saved', () => {
  const p = { title: '', body: null, archivedAt: null, draft: draft({ status: 'writing', title: 'Theirs' }) };
  assert.equal(titleOf(p), 'Theirs');
  assert.equal(titleOf({ ...p, draft: draft({ status: 'writing', title: '' }), title: 'Mine' }), 'Mine');
  // Cut in the middle, it stays until someone writes another one.
  const cut = draft({ status: 'stopped', title: 'Theirs', text: 'So far' });
  assert.equal(titleOf({ ...p, draft: cut }), 'Theirs');
  assert.equal(titleOf({ ...p, draft: cut, title: 'Mine' }), 'Mine');
  assert.equal(titleOf({ ...p, draft: cut, archivedAt: 1 }), '');
});

test('a page written again keeps what the agent has not reached', () => {
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text, marks: [] }] });
  const h = (text: string) => ({ ...p(text), type: 'heading', attrs: { level: 2 } });
  const under = { type: 'doc', content: [h('Old'), p('One'), p('Two')] };
  assert.deepEqual(pageWhile('', under), under);
  assert.deepEqual(pageWhile('## New\n\nFirst\nline', under).content, [h('New'), p('First line'), p('Two')]);
  // Plain text is a page too, and the last block is always a line to write on.
  assert.deepEqual(pageWhile('Plain', null).content, [p('Plain')]);
  assert.deepEqual(pageWhile('## Alone', null).content, [h('Alone'), { type: 'paragraph' }]);
});
