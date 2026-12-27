import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { modelDetail } from '../src/lib/labels.ts';
import { CLIS } from '../src/lib/server/engine/adapters.ts';
import type { Agent, AgentId } from '../src/lib/types.ts';

// Hors de Next, `next/headers` n'existe pas.
registerHooks({
  resolve: (spec, ctx, next) => (spec === 'next/headers' ? { url: 'data:text/javascript,export const cookies = async () => new Map()', shortCircuit: true } : next(spec, ctx)),
});
const { choose, PARSE } = await import('../src/lib/server/engine/models.ts');

// Sorties réelles des CLIs, raccourcies pour Codex.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/modeles-${name}`, import.meta.url), 'utf8');
const lists = { codex: PARSE.codex(fixture('codex.json')), muse: PARSE.muse(fixture('muse.txt')), gemini: PARSE.gemini(fixture('gemini.txt')) };

test('Codex : les modèles visibles seulement, chacun avec ses efforts', () => {
  assert.deepEqual(lists.codex, [
    { id: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', description: 'Rapide, pour le code et le travail courant.', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'], defaultEffort: 'medium' },
    { id: 'gpt-6-luna', name: 'GPT-6-Luna', description: 'Rapide et économique, pour les tâches simples.', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], defaultEffort: 'medium' },
  ]);
});

test('Muse : un modèle par ligne, sans l’avertissement', () => {
  assert.deepEqual(lists.muse.map((m) => [m.id, m.name]), [
    ['muse-wonder-1.0', 'Muse Wonder 1.0'], ['muse-ember-1.1', 'Muse Ember 1.1'], ['muse-ember-1.0', 'Muse Ember 1.0'], ['muse-spark-1.3', 'Muse Spark 1.3'], ['muse-spark-1.2', 'Muse Spark 1.2'],
  ]);
});

test('Gemini : une famille par modèle, les efforts dans l’ordre', () => {
  const efforts = ['low', 'medium', 'high', 'xhigh'];
  assert.deepEqual(lists.gemini, [
    { id: 'gemini-helium', name: 'Gemini Helium', description: '', efforts, defaultEffort: 'high' },
    { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen', description: '', efforts, defaultEffort: 'high' },
  ]);
});

test('modèle et effort arrivent au CLI', () => {
  const args = (id: AgentId, model: string, effort: string) => {
    const all = CLIS[id].command({ system: 's', prompt: 'p', model, effort, promptFile: '/x' }).args;
    return all.filter((a, i) => /^(-m|--model|--effort|--reasoning-effort)$/.test(all[i - 1] ?? '') || /^(-m|--model|--effort|--reasoning-effort|model_reasoning_effort=.*)$/.test(a)).join(' ');
  };
  assert.equal(args('claude', 'haiku', 'low'), '--model haiku --effort low');
  assert.equal(args('codex', 'gpt-6-luna', 'max'), 'model_reasoning_effort="max" -m gpt-6-luna');
  assert.equal(args('muse', 'muse-spark-1.3', 'low'), '--model muse-spark-1.3 --reasoning-effort low');
  // Chez Gemini, l'effort fait partie du nom et ne part jamais deux fois.
  assert.equal(args('gemini', 'gemini-helium', 'low'), '--model gemini-helium-low');
  assert.equal(args('gemini', 'gemini-helium', ''), '--model gemini-helium-high');
  assert.equal(args('gemini', 'gemini-4-hydrogen-medium', 'low'), '--model gemini-4-hydrogen-medium');
  assert.equal(args('gemini', '', 'low'), '--effort low');
  assert.equal(args('gemini', '', ''), '');
});

test('l’effort est validé contre le modèle choisi', () => {
  const agent = { id: 'codex', name: 'Codex', vendor: 'OpenAI', model: 'gpt-6.2-sol', effort: 'ultra', efforts: ['low', 'ultra'] } as Agent;
  const codex = (change: object) => choose(agent, change, lists.codex);
  assert.deepEqual(codex({ effort: 'max' }), { model: 'gpt-6.2-sol', effort: 'max' });
  // L'effort en place ne convient plus : il revient par défaut. Demandé, il est refusé.
  assert.deepEqual(codex({ model: 'gpt-6-luna' }), { model: 'gpt-6-luna', effort: '' });
  assert.throws(() => codex({ model: 'gpt-6-luna', effort: 'ultra' }), /GPT-6-Luna n’accepte pas/);
  // Hors catalogue, seuls les efforts du CLI comptent.
  assert.deepEqual(codex({ model: 'gpt-7' }), { model: 'gpt-7', effort: 'ultra' });
  assert.throws(() => codex({ model: 'gpt-7', effort: 'rapide' }), /Codex n’accepte pas/);
  // Un nom Gemini complet est rangé en famille et effort.
  assert.deepEqual(choose({ ...agent, id: 'gemini', effort: '' }, { model: 'gemini-helium-low' }, lists.gemini), { model: 'gemini-helium', effort: 'low' });
});

test('la liste des mentions dit le modèle et la réflexion', () => {
  const models = { claude: [], ...lists };
  const agent = { id: 'codex', vendor: 'OpenAI', model: 'gpt-6-luna', effort: 'high' } as const;
  assert.equal(modelDetail(agent, models), 'GPT-6-Luna, réflexion élevée');
  assert.equal(modelDetail({ ...agent, model: '' }, models), 'Modèle par défaut, réflexion élevée');
  assert.equal(modelDetail({ ...agent, model: 'gpt-7', effort: '' }, models), 'gpt-7');
  assert.equal(modelDetail({ ...agent, model: '', effort: '' }, models), 'OpenAI');
});
