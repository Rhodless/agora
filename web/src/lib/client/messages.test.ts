import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Debate, type Message, MESSAGE_PAGE as PAGE } from '../types.ts';
import {
  type Change,
  debateReaders,
  inConversation,
  inThread,
  joinPages,
  newerRun,
  passing,
  reading,
  withReaction,
} from './messages.ts';

const msg = (n: number, over: Partial<Message> = {}): Message => ({
  id: `m${n}`,
  problemId: 'p',
  threadId: null,
  authorKind: 'user',
  authorId: 'u',
  kind: 'text',
  status: 'done',
  text: `t${n}`,
  error: null,
  round: null,
  debate: null,
  replyTo: null,
  reactions: [],
  thread: null,
  createdAt: n,
  editedAt: null,
  deleted: false,
  ...over,
});
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => msg(from + i));
const got = (message: Message): Change => ({ type: 'message', message });
const ids = (l: Message[]) => l.map((m) => m.id).join(' ');

test('a message older than the loaded page leaves no hole in the history', () => {
  assert.equal(ids(inConversation(range(140, 142), 'p', got(msg(10)))), 'm140 m141 m142');
  assert.equal(inConversation(range(140, 142), 'p', got(msg(141, { text: 'x' })))[1]?.text, 'x');
  assert.equal(ids(inConversation(range(1, 2), 'other', got(msg(3)))), 'm1 m2');
});

test('my confirmed message replaces the optimistic one, even if the clock of this machine is ahead', () => {
  assert.equal(ids(inConversation([msg(99, { id: 'tmp-1', text: 'a' })], 'p', got(msg(5, { text: 'a' })))), 'm5');
});

test('a new read keeps the older messages only if they join it', () => {
  assert.equal(joinPages(range(1, 100), range(50, 49 + PAGE)).length, 49 + PAGE);
  assert.equal(joinPages(range(1, 60), range(100, 99 + PAGE))[0]?.id, 'm100');
  assert.equal(ids(joinPages(range(1, 5), range(2, 4))), 'm2 m3 m4');
});

test('what arrives during a read is replayed on its response', async () => {
  let answer = (_: Message[]) => {};
  const read = reading(
    () => new Promise<Message[]>((r) => (answer = r)),
    (l, c) => inConversation(l, 'p', c),
  );
  passing(got(msg(2, { text: 'done' })));
  passing(got(msg(3)));
  passing({ type: 'message_removed', id: 'm1', problemId: 'p', threadId: null });
  answer([msg(1), msg(2, { status: 'streaming', text: 'do' })]);
  assert.deepEqual(
    (await read).map((m) => [m.id, m.status, m.text]),
    [
      ['m2', 'done', 'done'],
      ['m3', 'done', 't3'],
    ],
  );
});

test('a thread follows its root and its replies, not those of others', () => {
  const t = { root: msg(1), replies: [msg(2, { threadId: 'm1' })] };
  assert.equal(inThread(t, got(msg(1, { text: 'x' }))).root.text, 'x');
  assert.equal(ids(inThread(t, got(msg(3, { threadId: 'm1' }))).replies), 'm2 m3');
  assert.equal(inThread(t, got(msg(3, { threadId: 'm9' }))), t);
});

test('an open thread says that its message was deleted', () => {
  const t = inThread(
    { root: msg(1), replies: [] },
    { type: 'message_removed', id: 'm1', problemId: 'p', threadId: null },
  );
  assert.deepEqual([t.root.deleted, t.root.text], [true, '']);
});

test('a reaction asked twice counts once, and the last one to leave takes the emoji away', () => {
  const twice = withReaction(withReaction(msg(1), 'u', '👍', true), 'u', '👍', true);
  assert.deepEqual(twice.reactions, [{ emoji: '👍', userIds: ['u'] }]);
  assert.deepEqual(withReaction(twice, 'v', '👍', true).reactions[0]?.userIds, ['u', 'v']);
  assert.deepEqual(withReaction(twice, 'u', '👍', false).reactions, []);
  assert.deepEqual(withReaction(msg(1), 'u', '👍', false).reactions, []);
});

test('a newer run leaves nothing to retry in the debate or the refusal before it', () => {
  const notice = msg(2, { authorKind: 'system', status: 'error', replyTo: 'm1' });
  const card = msg(3, { authorKind: 'system', kind: 'debate', replyTo: 'm1' });
  const answer = msg(4, { authorKind: 'agent', replyTo: 'm1' });
  assert.equal(newerRun(notice, [msg(1), notice]), undefined);
  assert.equal(newerRun(notice, [notice, answer]), 'm4');
  assert.equal(newerRun(notice, [notice, { ...answer, deleted: true }]), undefined);
  assert.equal(newerRun(card, [card, answer]), undefined);
  assert.equal(
    newerRun(card, [card, msg(5, { ...card, id: 'm5', createdAt: 5 }), msg(6, { ...card, id: 'm6', createdAt: 6 })]),
    'm6',
  );
  // Two notices that nobody can retry have no request in common.
  assert.equal(newerRun(msg(2, { authorKind: 'system' }), [msg(3)]), undefined);
});

test('a debate says who will read what is written in its thread', () => {
  const card = (n: number, debate: Partial<Debate>) =>
    msg(n, { kind: 'debate', debate: { status: 'running', round: 1, rounds: 3, ...debate } as Debate });
  const readers = (debate: Partial<Debate>) => debateReaders({ root: card(1, debate), replies: [msg(2)] });
  assert.equal(readers({ round: 2 }), 'round');
  assert.equal(readers({ round: 3 }), 'consensus');
  // The consensus being written has already read the thread.
  assert.equal(readers({ status: 'synthesizing', round: 3 }), 'nobody');
  assert.equal(readers({ status: 'done', round: 3 }), 'nobody');
  assert.equal(debateReaders({ root: msg(1), replies: [msg(2)] }), undefined);
  // Started again in a thread: the last one counts.
  assert.equal(
    debateReaders({ root: msg(1), replies: [card(2, { status: 'stopped' }), card(3, {}), msg(4)] }),
    'round',
  );
});
