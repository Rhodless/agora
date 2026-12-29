import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepFor } from './storage';

test('a session that ends keeps the texts of the same person, and nobody else finds them', () => {
  const kept: Record<string, unknown> = {};
  Object.assign(globalThis, {
    sessionStorage: Object.defineProperties(kept, {
      getItem: { value: (key: string) => kept[key] ?? null },
      setItem: { value: (key: string, text: string) => void (kept[key] = text) },
      removeItem: { value: (key: string) => void delete kept[key] },
    }),
  });
  keepFor('ada');
  Object.assign(kept, { 'agora:ask': '"Raise the price?"', other: 'not ours' });
  keepFor('ada');
  assert.equal(kept['agora:ask'], '"Raise the price?"');
  keepFor('bruno');
  assert.deepEqual(kept, { other: 'not ours', 'agora:person': '"bruno"' });
});
