import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Agent, Model, Provider } from '../../lib/types.gen.ts';
import { backAt, modelGroups, newAgent, planName, tightest, windowOf, withModel } from './rules.ts';

const model = (id: string, name: string, legacy = false, defaultEffort: string | null = null): Model => ({
  id,
  name,
  description: '',
  efforts: defaultEffort ? ['medium', 'high'] : [],
  defaultEffort,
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
  assert.deepEqual(withModel(sonnet, claude, null, [sonnet]), { model: null, effort: null, name: 'Opus 5.6' });
  assert.deepEqual(withModel(agent('Claude', claude), claude, 'sonnet', []), { model: 'sonnet', effort: null });
  assert.deepEqual(withModel(agent('Codex', { ...claude, vendor: 'openai' }), claude, 'sonnet', []), {
    model: 'sonnet',
    effort: null,
  });
  assert.equal(withModel(agent('Auto Router', router), router, 'moon/kimi', []).name, 'Kimi K3');
  assert.equal(withModel(agent('Kimi K3', router, 'moon/kimi'), router, 'typed/by-hand', []).name, 'typed/by-hand');
});

test('another model thinks as much as the one before, if it can', () => {
  const p = { ...claude, models: [model('opus', 'Opus', false, 'high'), model('sonnet', 'Sonnet', false, 'medium')] };
  const effort = (now: string | null, to: string) =>
    withModel({ ...agent('Claude', p), effort: now }, p, to, []).effort;
  assert.equal(effort(null, 'sonnet'), 'high', 'what was on screen, even if nobody had chosen it');
  assert.equal(effort('medium', 'sonnet'), null, 'the level that is recommended');
  assert.equal(effort('high', 'typed-by-hand'), null);
});

test('a plan has the name people know', () => {
  const named = (vendor: string, plan: string | null) => planName({ vendor, plan } as Provider, 'Meta');
  assert.deepEqual(
    [named('anthropic', 'Claude Max'), named('openai', 'Plus'), named('openai', null), named('meta', null)],
    ['Claude Max', 'ChatGPT Plus', 'ChatGPT', 'Meta'],
  );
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
