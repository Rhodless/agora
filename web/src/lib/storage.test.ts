import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { local } from './storage.ts';

const kept = new Map<string, string>();
const working = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => void kept.set(k, v),
  removeItem: (k: string) => void kept.delete(k),
};
const use = (storage: object) =>
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
afterEach(() => kept.clear());

test('a value comes back under one prefix, and null forgets it', () => {
  use(working);
  local.write('group', '');
  assert.deepEqual([...kept], [['agora:group', '""']]);
  assert.equal(local.read('group', 'status'), '');
  local.write('group', null);
  assert.equal(local.read('group', 'status'), 'status');
});

test('a damaged, full or refused storage never throws', () => {
  use(working);
  kept.set('agora:shell', '{');
  assert.equal(local.read('shell', 1), 1);
  const refuse = () => {
    throw new Error('refused');
  };
  use({ getItem: refuse, setItem: refuse, removeItem: refuse });
  local.write('shell', 2);
  local.write('shell', null);
  assert.equal(local.read('shell', 1), 1);
});
