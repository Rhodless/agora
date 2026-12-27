import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Agent, Model, Provider } from '../../lib/types.gen.ts';
import { backAt, modelGroups, newAgent, tightest, windowOf, withModel } from './rules.ts';

const model = (id: string, name: string, legacy = false): Model => ({
  id,
  name,
  description: '',
  efforts: [],
  defaultEffort: null,
  legacy,
});
const claude = {
  id: 'claude-cli',
  vendor: 'anthropic',
  label: 'Claude Code',
  defaultModel: 'opus',
  models: [model('opus-5', 'Opus 5', true), model('opus', 'Opus 5.6'), model('sonnet', 'Sonnet 5.6')],
} as Provider;
const router = {
  id: 'openrouter',
  vendor: 'openrouter',
  label: 'OpenRouter',
  defaultModel: 'auto',
  models: [model('auto', 'Auto Router'), model('z/glm', 'Z.AI: GLM 5.2'), model('moon/kimi', 'MoonshotAI: Kimi K3')],
} as Provider;
const agent = (name: string, p: Provider, model: string | null = null) =>
  ({ id: name, name, providerId: p.id, model }) as Agent;

test('a new model needs no name and no choice', () => {
  const first = agent('Claude', claude);
  assert.deepEqual(newAgent(claude, []), { name: 'Claude', providerId: 'claude-cli', model: null, effort: null });
  const second = newAgent(claude, [first]);
  assert.deepEqual([second.name, second.model], ['Sonnet 5.6', 'sonnet'], 'another model of the same plan');
  const third = newAgent(claude, [first, agent('Sonnet 5.6', claude, 'sonnet')]);
  assert.deepEqual([third.name, third.model], ['Opus 5.6', null], 'every model is taken: the recommended one again');
  assert.equal(newAgent({ ...claude, id: 'key' }, [first]).name, 'Opus 5.6', 'the same company, with a key');
  assert.equal(newAgent({ ...router, models: [], defaultModel: null }, []).name, 'OpenRouter');
  const taken = [agent('claude', claude), agent('OPUS 5.6', claude, 'sonnet')];
  assert.equal(newAgent({ ...claude, id: 'key' }, taken).name, 'Opus 5.6 (2)');
});

test('a name that says the model follows it, the others stay', () => {
  const sonnet = agent('Sonnet 5.6', claude, 'sonnet');
  assert.deepEqual(withModel(sonnet, claude, null, [sonnet]), { model: null, name: 'Opus 5.6' });
  assert.deepEqual(withModel(agent('Claude', claude), claude, 'sonnet', []), { model: 'sonnet' });
  assert.deepEqual(withModel(agent('Codex', { ...claude, vendor: 'openai' }), claude, 'sonnet', []), {
    model: 'sonnet',
  });
  assert.equal(withModel(agent('Auto Router', router), router, 'moon/kimi', []).name, 'Kimi K3');
  assert.equal(withModel(agent('Kimi K3', router, 'moon/kimi'), router, 'typed/by-hand', []).name, 'typed/by-hand');
});

test('models are listed by company, the older ones last', () => {
  assert.deepEqual(
    modelGroups(router.models).map((g) => [g.company, g.models[0]!.name]),
    [
      ['', 'Auto Router'],
      ['MoonshotAI', 'Kimi K3'],
      ['Z.AI', 'GLM 5.2'],
    ],
  );
  assert.deepEqual(
    modelGroups(claude.models).map((g) => g.company),
    ['', null],
  );
});

test('quotas', () => {
  const now = 1_800_000_000_000;
  const limit = (usedPercent: number, resetsAt: number | null, windowMinutes: number | null = 300) => ({
    usedPercent,
    resetsAt,
    windowMinutes,
  });
  assert.equal(tightest([limit(42, now), limit(61, now)])?.usedPercent, 61);
  assert.equal(backAt([limit(100, now + 1), limit(100, now + 5), limit(40, now + 9)], now), now + 5);
  assert.equal(backAt([limit(100, now + 1), limit(100, null)], now), null, 'one of them does not say');
  assert.equal(backAt([limit(100, now - 1)], now), null, 'it is over');
  assert.deepEqual(
    [300, 10_080, 1440, 90, null].map((m) => Object.values(windowOf(m)).join(' ')),
    ['hours 5', 'weeks 1', 'days 1', 'other 1', 'other 1'],
  );
});
