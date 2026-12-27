import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { optimistic, reread } from './optimistic.ts';

const KEY = ['problem', 'p'];
const soon = () => new Promise<void>((r) => setTimeout(r, 5));

/** A server with one row, and a screen that shows it. */
async function open() {
  const server = { status: 'open', priority: 'low' };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const screen = new QueryObserver(qc, { queryKey: KEY, queryFn: async () => ({ ...server }) });
  const seen: string[] = [];
  const stop = screen.subscribe(({ data }) => {
    const now = data && `${data.status} ${data.priority}`;
    if (now && now !== seen.at(-1)) seen.push(now);
  });
  await soon();
  const change = (patch: Partial<typeof server>, answer: Promise<void>) =>
    optimistic(
      qc,
      [KEY],
      () => qc.setQueryData<typeof server>(KEY, (p) => p && { ...p, ...patch }),
      async () => {
        await answer;
        Object.assign(server, patch);
        reread(qc, KEY); // The live event of this write.
      },
    );
  return { qc, server, seen, change, close: () => (stop(), qc.clear()) };
}

test('two quick changes never flip back, whatever the order of the answers', async () => {
  const { seen, change, close } = await open();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const both = [change({ status: 'decided' }, first.promise), change({ priority: 'urgent' }, second.promise)];
  await soon();
  first.resolve();
  await soon();
  second.resolve();
  await Promise.all(both);
  await soon();
  assert.deepEqual(seen, ['open low', 'decided low', 'decided urgent']);
  close();
});

test('a wider read leaves alone what is being written', async () => {
  const { qc, seen, change, close } = await open();
  const answer = Promise.withResolvers<void>();
  const write = change({ status: 'decided' }, answer.promise);
  await soon();
  reread(qc, ['problem']); // The live event of a status, which touches every problem.
  await soon();
  answer.resolve();
  await write;
  await soon();
  assert.deepEqual(seen, ['open low', 'decided low']);
  close();
});

test('a refused change goes back alone', async () => {
  const { seen, change, close } = await open();
  const refused = change({ status: 'decided' }, Promise.reject(new Error('no')));
  const kept = change({ priority: 'urgent' }, soon());
  await assert.rejects(refused);
  await kept;
  await soon();
  assert.equal(seen.at(-1), 'open urgent');
  close();
});
