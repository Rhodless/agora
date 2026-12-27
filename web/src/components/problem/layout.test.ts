import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slide, viewOf } from './layout.ts';

const view = (query: string, wide = true, kept: string | null = null) => viewOf(new URLSearchParams(query), wide, kept);

test('the address wins over the view last chosen', () => {
  assert.equal(view(''), 'split');
  assert.equal(view('', true, 'page'), 'page');
  assert.equal(view('view=split', true, 'page'), 'split');
  assert.equal(view('view=chat', true, 'page'), 'chat');
  assert.equal(view('thread=t', true, 'page'), 'split');
  assert.equal(view('message=m', true, 'page'), 'split');
  assert.equal(view('view=page&thread=t'), 'page');
});

test('a link to a message, clicked in the chat alone, stays there', () => {
  assert.equal(viewOf(new URLSearchParams('message=m'), true, null, 'chat'), 'chat');
  assert.equal(viewOf(new URLSearchParams('message=m'), true, null, 'page'), 'split');
  assert.equal(viewOf(new URLSearchParams(''), true, null, 'chat'), 'split');
});

test('a small screen shows the page, or the chat when the link points there', () => {
  assert.equal(view('', false, 'split'), 'page');
  assert.equal(view('view=split', false), 'page');
  assert.equal(view('thread=t', false), 'chat');
});

test('each side starts where it was', () => {
  assert.deepEqual(slide('split', 'chat', 1192, 440), { chat: 752 });
  assert.deepEqual(slide('chat', 'split', 1192, 440), { page: -752 });
  // The column fills 752 px, then stands 188 px from the edge of 1192.
  assert.deepEqual(slide('split', 'page', 1192, 440), { page: -188 });
  assert.deepEqual(slide('page', 'split', 1192, 440), { page: 188 });
  assert.deepEqual(slide('page', 'chat', 1192, 440), {});
});
