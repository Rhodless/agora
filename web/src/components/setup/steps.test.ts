import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Agent, Provider } from '../../lib/types.gen.ts';
import {
  around,
  BEATS,
  beatAt,
  companyOf,
  endOf,
  missingAgents,
  pathOf,
  proposeAgents,
  ROUNDS,
  readSetupToken,
  resumeAt,
  SPEAKERS,
  stepAt,
} from './steps.ts';

test('only a team is asked for a mail server', () => {
  assert.deepEqual(pathOf(false), ['language', 'how', 'who', 'models', 'first']);
  assert.equal(around('who', 'owner', true).next, 'mail');
  assert.equal(around('who', 'owner', false).next, 'models');
  assert.equal(around('first', 'configure', true).next, null);
});

test('back never crosses the creation of the owner', () => {
  assert.equal(around('language', 'owner', false).back, null);
  assert.equal(around('who', 'owner', false).back, 'how');
  assert.equal(around('models', 'configure', false).back, null);
  assert.equal(around('models', 'configure', true).back, 'mail');
  assert.equal(around('mail', 'configure', true).back, null);
});

test('the address cannot lead to a step that is not there', () => {
  assert.equal(stepAt(null, 'owner', false), 'language');
  assert.equal(stepAt('models', 'owner', false), 'language');
  assert.equal(stepAt('how', 'owner', false), 'how');
  assert.equal(stepAt('who', 'configure', false), null);
  assert.equal(stepAt('mail', 'configure', false), null);
  assert.equal(stepAt('mail', 'configure', true), 'mail');
  // Steps of an earlier version, kept in a bookmark.
  for (const gone of ['nonsense', 'agents', 'debates']) assert.equal(stepAt(gone, 'configure', true), null);
});

test('without an address, the setup comes back where the server left it', () => {
  const none = { team: false, mail: false, agents: false };
  assert.equal(resumeAt(none), 'models');
  assert.equal(resumeAt({ ...none, team: true }), 'mail');
  assert.equal(resumeAt({ ...none, team: true, mail: true }), 'models');
  assert.equal(resumeAt({ ...none, team: true, agents: true }), 'models');
  // Wherever it comes back, the step exists on this path.
  for (const team of [true, false])
    for (const mail of [true, false])
      for (const agents of [true, false]) assert.ok(stepAt(resumeAt({ team, mail, agents }), 'configure', team));
});

test('the setup code is read from the link or alone', () => {
  assert.equal(readSetupToken(' abc-123 '), 'abc-123');
  assert.equal(readSetupToken('http://10.0.0.4:3400/setup?token=abc-123'), 'abc-123');
  assert.equal(readSetupToken('http://10.0.0.4:3400/setup?step=who&token=a%2Bb#x'), 'a+b');
  assert.equal(readSetupToken(''), '');
});

test('a work address names the company, a public mailbox does not', () => {
  assert.deepEqual(companyOf('Ana@Acme.com'), { domain: 'acme.com', workspace: 'Acme' });
  assert.deepEqual(companyOf('ana@gmail.com'), { domain: '', workspace: '' });
  for (const typing of ['', 'ana', 'ana@', 'ana@ac'])
    assert.deepEqual(companyOf(typing), { domain: '', workspace: '' });
});

const p = (id: string, vendor: Provider['vendor'], state: Provider['state'], label: string) =>
  ({ id, vendor, state, label }) as Provider;
const roles = { simple: 'Defend', risks: 'Doubt', critic: (name: string) => `${name} critic` };

test('one agent per provider that answers, never two with one name', () => {
  const agents = proposeAgents([
    p('1', 'anthropic', 'ok', 'Claude Code'),
    p('2', 'openai', 'signed_out', 'Codex'),
    p('3', 'anthropic', 'ok', 'Anthropic'),
    p('4', 'custom', 'ok', 'Ollama'),
    p('5', 'custom', 'ok', 'Ollama'),
  ]);
  assert.deepEqual(
    agents.map((a) => [a.providerId, a.name]),
    [
      ['1', 'Claude'],
      ['3', 'Anthropic'],
      ['4', 'Ollama'],
      ['5', 'Ollama 2'],
    ],
  );
  assert.ok(agents.every((a) => a.model === null));
  assert.deepEqual(proposeAgents([], { roles }), []);
});

test('a provider alone gets two agents that disagree: a debate needs two', () => {
  const claude = p('1', 'anthropic', 'ok', 'Claude Code');
  const pair = proposeAgents([claude, p('2', 'openai', 'missing', 'Codex')], { roles });
  assert.deepEqual(
    pair.map((a) => [a.providerId, a.name, a.instructions]),
    [
      ['1', 'Claude', 'Defend'],
      ['1', 'Claude critic', 'Doubt'],
    ],
  );
  assert.equal(proposeAgents([claude]).length, 1);
  assert.ok(proposeAgents([claude, p('2', 'openai', 'ok', 'Codex')], { roles }).every((a) => !a.instructions));
});

test('a provider connected later gets its agent, a deleted agent stays deleted', () => {
  const claude = p('1', 'anthropic', 'ok', 'Claude Code');
  const agent = (providerId: string, name: string, deleted = false) => ({ providerId, name, deleted }) as Agent;
  assert.equal(missingAgents([], [claude], roles).length, 2);
  assert.deepEqual(missingAgents([agent('1', 'Claude')], [claude], roles), []);
  assert.deepEqual(missingAgents([agent('1', 'Claude', true)], [claude], roles), []);
  const later = missingAgents([agent('1', 'Claude')], [claude, p('6', 'anthropic', 'ok', 'Anthropic')], roles);
  assert.deepEqual(
    later.map((a) => [a.providerId, a.name, a.instructions]),
    [['6', 'Anthropic', '']],
  );
});

test('each round of the example lets everyone speak, and the consensus closes it', () => {
  for (let r = 0; r < ROUNDS; r++) assert.equal(beatAt(endOf(r)).said, SPEAKERS);
  assert.equal(endOf(ROUNDS), BEATS.length - 1);
});
