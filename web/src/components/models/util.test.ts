import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Model } from '../../lib/types.gen.ts';
import { backAt, callsOf, effortsOf, findModels, freeName, standing, stepsOf, typedId, windowOf } from './util.ts';

const model = (id: string, name: string, rest: Partial<Model> = {}): Model => ({ id, name, description: '', efforts: [], defaultEffort: null, legacy: false, ...rest });
const now = new Date(2027, 0, 1, 9).getTime();
const HOUR = 3_600_000;

test('a provider says what the reader can expect', () => {
  const p = { access: 'subscription' as const, models: [model('a', 'A')], limits: [] };
  assert.deepEqual(standing({ ...p, state: 'ok' }), { key: 'ready', count: 1 });
  assert.equal(standing({ ...p, state: 'ok', models: [] }).key, 'readyBare');
  assert.equal(standing({ ...p, state: 'signed_out' }).key, 'signedOut');
  assert.equal(standing({ ...p, state: 'signed_out', access: 'api_key' }).key, 'keyRefused');
  assert.equal(standing({ ...p, state: 'limited' }).key, 'limited');
  const full = (resetsAt: number) => ({ windowMinutes: 300, usedPercent: 100, resetsAt });
  assert.deepEqual(standing({ ...p, state: 'limited', limits: [full(now + HOUR)] }, now), { key: 'limitedUntilToday', at: now + HOUR });
  assert.equal(standing({ ...p, state: 'limited', limits: [full(now + 48 * HOUR)] }, now).key, 'limitedUntil');
});

test('quota comes back when the last full window reopens', () => {
  const limit = (usedPercent: number, resetsAt: number | null) => ({ windowMinutes: 300, usedPercent, resetsAt });
  assert.equal(backAt([limit(100, now + 1), limit(100, now + 5), limit(40, now + 9)], now), now + 5);
  assert.equal(backAt([limit(100, null)], now), null);
  assert.equal(backAt([limit(100, now - 1)], now), null);
  assert.equal(backAt([limit(40, now + 1)], now), null);
});

test('windows read in their natural unit', () => {
  assert.deepEqual([300, 10_080, 1440, 90, null].map((m) => windowOf(m)), [
    { unit: 'hours', count: 5 }, { unit: 'weeks', count: 1 }, { unit: 'days', count: 1 }, { unit: 'minutes', count: 90 }, { unit: 'total', count: 1 },
  ]);
});

test('model search covers name, id and description, older versions last', () => {
  const list = [model('old-pro', 'Pro 1', { legacy: true }), model('mini', 'Mini', { description: 'Cheaper than Pro' }), model('pro-2', 'Pro 2')];
  assert.deepEqual(findModels(list, 'pro').map((m) => m.id), ['pro-2', 'mini', 'old-pro']);
  assert.deepEqual(findModels(list, '2 PRO').map((m) => m.id), ['pro-2']);
  assert.equal(findModels(list, '').length, 3);
  assert.equal(typedId(list, ' pro-3 '), 'pro-3');
  for (const q of ['', 'mini', 'pro 3', '--help']) assert.equal(typedId(list, q), null);
});

test('reasoning levels follow the model, then the provider', () => {
  const p = { models: [model('a', 'A', { efforts: ['low'] }), model('b', 'B')], defaultModel: 'a', efforts: ['low', 'max'] } as never;
  assert.deepEqual([null, 'b', 'typed'].map((id) => effortsOf(p, id)), [['low'], [], ['low', 'max']]);
});

test('proposed names are free', () => {
  assert.equal(freeName([], 'Claude'), 'Claude');
  assert.equal(freeName(['claude'], 'Claude', 'Opus'), 'Opus');
  assert.equal(freeName(['Claude', 'Claude 2'], 'Claude'), 'Claude 3');
});

test('rounds: blind first, converge last, disagree between', () => {
  assert.deepEqual([1, 2, 3, 6].map((n) => stepsOf(n).map((s) => `${s.kind} ${s.from}-${s.to}`)), [
    ['position 1-1'],
    ['position 1-1', 'convergence 2-2'],
    ['position 1-1', 'critique 2-2', 'convergence 3-3'],
    ['position 1-1', 'critique 2-5', 'convergence 6-6'],
  ]);
  assert.equal(callsOf(3, 3), 10);
});
