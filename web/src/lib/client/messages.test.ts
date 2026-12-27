import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Message, MESSAGE_PAGE as PAGE } from '../types.ts';
import { type Change, inConversation, inThread, joinPages, passing, reading } from './messages.ts';

const msg = (n: number, over: Partial<Message> = {}): Message => ({
  id: `m${n}`, problemId: 'p', threadId: null, authorKind: 'user', authorId: 'u', kind: 'text', status: 'done', text: `t${n}`, error: null, round: null,
  debate: null, replyTo: null, reactions: [], thread: null, createdAt: n, editedAt: null, deleted: false, ...over,
});
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));
const got = (message: Message): Change => ({ type: 'message', message });
const ids = (l: Message[]) => l.map((m) => m.id).join(' ');

test('a message older than the loaded page leaves no hole in the history', () => {
  assert.equal(ids(inConversation(range(140, 142), 'p', got(msg(10)))), 'm140 m141 m142');
  assert.equal(inConversation(range(140, 142), 'p', got(msg(141, { text: 'x' })))[1].text, 'x');
  assert.equal(ids(inConversation(range(1, 2), 'other', got(msg(3)))), 'm1 m2');
});

test('my confirmed message replaces the optimistic one, even if the clock of this machine is ahead', () => {
  assert.equal(ids(inConversation([msg(99, { id: 'tmp-1', text: 'a' })], 'p', got(msg(5, { text: 'a' })))), 'm5');
});

test('a new read keeps the older messages only if they join it', () => {
  assert.equal(joinPages(range(1, 100), range(50, 49 + PAGE)).length, 49 + PAGE);
  assert.equal(joinPages(range(1, 60), range(100, 99 + PAGE))[0].id, 'm100');
  assert.equal(ids(joinPages(range(1, 5), range(2, 4))), 'm2 m3 m4');
});

test('what arrives during a read is replayed on its response', async () => {
  let answer = (_: Message[]) => {};
  const read = reading(() => new Promise<Message[]>((r) => (answer = r)), (l, c) => inConversation(l, 'p', c));
  passing(got(msg(2, { text: 'done' })));
  passing(got(msg(3)));
  passing({ type: 'message_removed', id: 'm1', problemId: 'p', threadId: null });
  answer([msg(1), msg(2, { status: 'streaming', text: 'do' })]);
  assert.deepEqual((await read).map((m) => [m.id, m.status, m.text]), [['m2', 'done', 'done'], ['m3', 'done', 't3']]);
});

test('a thread follows its root and its replies, not those of others', () => {
  const t = { root: msg(1), replies: [msg(2, { threadId: 'm1' })] };
  assert.equal(inThread(t, got(msg(1, { text: 'x' }))).root.text, 'x');
  assert.equal(ids(inThread(t, got(msg(3, { threadId: 'm1' }))).replies), 'm2 m3');
  assert.equal(inThread(t, got(msg(3, { threadId: 'm9' }))), t);
});
