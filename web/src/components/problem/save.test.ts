import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { BodyUpdate } from '../../lib/types.ts';
import { same } from './edits.ts';
import { createSaver, type Draft } from './save.ts';

const page = (...lines: string[]) => ({
  type: 'doc',
  content: lines.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })),
});
/** What the real server does: the keys come back in another order. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(sorted)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.entries(v)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, x]) => [k, sorted(x)]),
        )
      : v;

function bench(t: TestContext, draft: Draft | null = null) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = { body: page('one', 'two') as unknown, bodyVersion: 1 };
  const b = {
    server,
    screen: (draft?.body ?? server.body) as unknown,
    draft,
    states: [] as string[],
    why: undefined as string | undefined,
    before: async () => {},
    after: async () => {},
    puts: 0,
  };
  const saver = createSaver({ ...server }, draft, {
    read: () => ({ body: b.screen, bodyText: '' }),
    show: (body) => void (b.screen = body),
    put: async (v: BodyUpdate) => {
      b.puts++;
      await b.before();
      if (v.bodyVersion !== server.bodyVersion) throw Object.assign(new Error('conflict'), { status: 409 });
      Object.assign(server, { body: sorted(v.body), bodyVersion: server.bodyVersion + 1 });
      await b.after();
      return server.bodyVersion;
    },
    latest: async () => ({ ...server }),
    store: { keep: (d) => void (b.draft = structuredClone(d)), forget: () => void (b.draft = null) },
    onState: (s, why) => void (b.states.push(s), (b.why = why)),
  });
  const type = (...lines: string[]) => void ((b.screen = page(...lines)), saver.edited());
  const settle = async () => {
    for (let i = 0; i < 40; i++) await Promise.resolve();
  };
  const wait = async (ms: number) => void (t.mock.timers.tick(ms), await settle());
  const other = (...lines: string[]) =>
    void Object.assign(server, { body: sorted(page(...lines)), bodyVersion: server.bodyVersion + 1 });
  return Object.assign(b, { saver, type, wait, settle, other, last: () => b.states.at(-1) });
}
const fail =
  (status: number, message = '') =>
  async () => {
    throw Object.assign(new Error(message), { status });
  };
const equal = (a: unknown, b: unknown) => assert.ok(same(a, b), `${JSON.stringify(a)}\n${JSON.stringify(b)}`);

test('what is typed during a save is saved after it', async (t) => {
  const b = bench(t);
  let answer = () => {};
  b.after = () => new Promise((r) => (answer = r));
  b.type('one', 'two!');
  await b.wait(700);
  b.type('one', 'two!!');
  answer();
  b.after = async () => {};
  await b.wait(700);
  equal(b.server.body, page('one', 'two!!'));
  assert.equal(b.last(), 'saved');
  assert.equal(b.draft, null);
});

test('changes in different blocks are merged without a word', async (t) => {
  const b = bench(t);
  b.type('one', 'two by Tom');
  b.other('one by Ada', 'two');
  await b.wait(700);
  equal(b.server.body, page('one by Ada', 'two by Tom'));
  equal(b.screen, b.server.body);
  assert.ok(!b.states.includes('conflict'));
});

test('changes in the same block wait for a choice, and both texts can be kept', async (t) => {
  for (const choice of ['mine', 'theirs'] as const) {
    await t.test(choice, async (t) => {
      const b = bench(t);
      b.type('Tom', 'two');
      b.other('Ada', 'two');
      await b.wait(700);
      assert.equal(b.last(), 'conflict');
      equal(b.draft!.body, page('Tom', 'two'));
      await b.saver.resolve(choice);
      equal(b.server.body, page(choice === 'mine' ? 'Tom' : 'Ada', 'two'));
      equal(b.screen, b.server.body);
      assert.equal(b.last(), 'saved');
    });
  }
});

test('a lost answer is not a conflict, even when more was typed since', async (t) => {
  const b = bench(t);
  b.after = fail(0);
  b.type('one', 'two!');
  await b.wait(700);
  assert.equal(b.last(), 'failed');
  b.after = async () => {};
  b.type('one', 'two!!');
  await b.wait(700);
  equal(b.server.body, page('one', 'two!!'));
  assert.ok(!b.states.includes('conflict'));
});

test('an outage is tried again, a refusal is not', async (t) => {
  const b = bench(t);
  b.before = fail(0);
  b.type('one', 'two!');
  await b.wait(700);
  await b.wait(5000);
  assert.equal(b.puts, 2);
  b.before = async () => {};
  await b.wait(5000);
  assert.equal(b.last(), 'saved');

  b.before = fail(413, 'too long');
  b.type('one', 'two!!');
  await b.wait(700);
  assert.deepEqual([b.last(), b.why, b.puts], ['refused', 'too long', 4]);
  await b.wait(60_000);
  assert.equal(b.puts, 4);
  assert.ok(b.draft);
});

test('leaving keeps the text, and coming back sends it', async (t) => {
  const b = bench(t);
  b.type('one', 'two!');
  b.before = fail(0);
  b.saver.leave(true);
  await b.settle();
  equal(b.draft!.body, page('one', 'two!'));
  assert.equal(b.puts, 1);
  t.mock.timers.reset();

  const back = bench(t, b.draft);
  back.other('one by Ada', 'two');
  back.saver.open();
  await back.settle();
  equal(back.server.body, page('one by Ada', 'two!'));
  assert.equal(back.draft, null);
});

test('a change of someone else shows at once, unless some text is waiting', async (t) => {
  const b = bench(t);
  b.other('Ada', 'two');
  b.saver.remote({ ...b.server });
  equal(b.screen, page('Ada', 'two'));
  b.type('Ada', 'two!');
  b.other('Ada!', 'two');
  b.saver.remote({ ...b.server });
  equal(b.screen, page('Ada', 'two!'));
  await b.wait(700);
  equal(b.screen, page('Ada!', 'two!'));
});
