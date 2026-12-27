import { execFile } from 'node:child_process';
import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type Agent, AGENT_IDS, type AgentId, type ModelOption } from '../../types.ts';
import { HttpError } from '../http.ts';
import { AGENT_INFO } from '../store.ts';
import { CLIS, GEMINI_EFFORTS, splitGemini } from './adapters.ts';
import { sandboxEnv, sandboxProfile, workdir } from './sandbox.ts';

// Modèles que chaque CLI propose au compte connecté. Ces commandes ne font que lister : elles n'entament aucun quota.

const option = (id: string, name: string, description: string, efforts: string[], defaultEffort: string | null = null): ModelOption => ({ id, name, description, efforts, defaultEffort });

/** Le CLI de Claude n'a pas de commande de liste. Ce sont ses alias : ils suivent la dernière version de chaque modèle. */
const CLAUDE = [
  option('fable', 'Fable 5.2', 'Le plus capable, pour les sujets les plus difficiles.', AGENT_INFO.claude.efforts),
  option('opus', 'Opus 5.6', 'Pour les sujets complexes, moins coûteux que Fable.', AGENT_INFO.claude.efforts),
  option('sonnet', 'Sonnet 5.6', 'Un bon équilibre entre qualité et coût.', AGENT_INFO.claude.efforts),
  option('haiku', 'Haiku 5.5', 'Le plus économique, pour les questions simples.', AGENT_INFO.claude.efforts),
];

// Codex décrit ses modèles en anglais. La phrase sert de clé, et non le nom : si Codex la change, l'ancienne traduction ne ment pas.
const FRENCH: Record<string, string> = {
  'Fast, go-to model for coding and everyday work.': 'Rapide, pour le code et le travail courant.',
  'Efficient model that excels at visual understanding and computer use.': 'Économe, fort en lecture d’images.',
  'Previous generation model for coding and everyday work.': 'Génération précédente, pour le travail courant.',
  'Fast and affordable model for easier tasks.': 'Rapide et économique, pour les tâches simples.',
  'Legacy model for coding and everyday work.': 'Ancien modèle, pour le travail courant.',
  'Legacy balanced model for agentic coding.': 'Ancien modèle équilibré, pour le code.',
  'Legacy fast model for simpler tasks.': 'Ancien modèle rapide, pour les tâches simples.',
};

type Listed = Exclude<AgentId, 'claude'>;

/** Lit la sortie de chaque commande de liste. */
export const PARSE: Record<Listed, (out: string) => ModelOption[]> = {
  codex: (out) =>
    (JSON.parse(out).models as any[])
      .filter((m) => m.visibility === 'list')
      .map((m) => option(m.slug, m.display_name, FRENCH[m.description] ?? m.description ?? '', m.supported_reasoning_levels.map((l: any) => l.effort), m.default_reasoning_level ?? null)),
  // « muse-spark-1.3 » devient « Muse Spark 1.3 ». Une ligne avec des espaces est un avertissement.
  muse: (out) =>
    (out.match(/^muse-\S+$/gm) ?? []).map((id) => option(id, id.replace(/(^|-)(\w)/g, (_, dash, c) => (dash && ' ') + c.toUpperCase()), '', AGENT_INFO.muse.efforts)),
  gemini: (out) => {
    const families = new Map<string, { name: string; efforts: Set<string> }>();
    for (const [, id, name] of out.matchAll(/^(\S+)\t(.+)$/gm)) {
      const { model, effort } = splitGemini(id, '');
      if (!effort) continue;
      const family = families.get(model) ?? { name: name.replace(/\s*\([^)]*\)\s*$/, ''), efforts: new Set() };
      families.set(model, family);
      family.efforts.add(effort);
    }
    return [...families].map(([id, f]) => option(id, f.name, '', GEMINI_EFFORTS.filter((e) => f.efforts.has(e)), 'high'));
  },
};

const LIST: Record<Listed, string[]> = {
  codex: ['debug', 'models'],
  muse: ['exec', '--disable-shell', '--disable-write', '--no-foreign-personal-context', '--no-session-log', '--list-models'],
  gemini: ['models'],
};

/** Si un CLI ne répond pas : de quoi choisir quand même. */
const FALLBACK: Record<Listed, ModelOption[]> = {
  codex: [
    option('gpt-6.2-sol', 'GPT-6.2-Sol', 'Rapide, pour le code et le travail courant.', AGENT_INFO.codex.efforts, 'medium'),
    option('gpt-6.1-terra', 'GPT-6.1 Terra', 'Économe, fort en lecture d’images.', AGENT_INFO.codex.efforts, 'low'),
    option('gpt-6-luna', 'GPT-6-Luna', 'Rapide et économique, pour les tâches simples.', ['low', 'medium', 'high', 'xhigh', 'max'], 'medium'),
  ],
  muse: PARSE.muse('muse-wonder-1.0\nmuse-ember-1.1\nmuse-spark-1.3\nmuse-spark-1.2'),
  gemini: [option('gemini-helium', 'Gemini Helium', '', GEMINI_EFFORTS, 'high'), option('gemini-4-hydrogen', 'Gemini Hydrogen', '', GEMINI_EFFORTS, 'high')],
};

async function read(id: Listed): Promise<ModelOption[]> {
  const dir = workdir();
  // `codex debug` n'a pas d'option pour ignorer la configuration de la personne, et refuse de partir sans la lire.
  const config = id === 'codex' ? `(allow file-read-data (literal ${JSON.stringify(join(homedir(), '.codex/config.toml'))}))` : '';
  try {
    const call = promisify(execFile)('/usr/bin/sandbox-exec', ['-p', sandboxProfile(id, dir) + config, CLIS[id].bin, ...LIST[id]], {
      cwd: join(dir, 'vide'), env: sandboxEnv(id, dir), timeout: 15_000, killSignal: 'SIGKILL', maxBuffer: 20_000_000,
    });
    call.child.stdin?.end();
    const models = PARSE[id]((await call).stdout);
    if (!models.length) throw new Error('liste vide');
    return models;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Commun à toutes les copies du module que Next crée par route.
const g = globalThis as unknown as { __agoraModels?: Map<AgentId, { until: number; list: Promise<ModelOption[]> }> };
const cache = (g.__agoraModels ??= new Map());

/** Modèles d'un agent, gardés une heure. Ne rejette jamais : la dernière liste connue, ou une liste fixe, prend le relais. */
export function modelsOf(id: AgentId): Promise<ModelOption[]> {
  if (id === 'claude') return Promise.resolve(CLAUDE);
  const known = cache.get(id);
  if (known && known.until > Date.now()) return known.list;
  const entry = {
    until: Date.now() + 3_600_000,
    list: read(id).catch((e) => {
      console.error(`[agora] liste des modèles de ${id} :`, String(e.stderr || (e.killed && 'pas de réponse en 15 s') || e).slice(-500));
      entry.until = Date.now() + 60_000;
      return known?.list ?? FALLBACK[id];
    }),
  };
  cache.set(id, entry);
  return entry.list;
}

export async function catalog(): Promise<Record<AgentId, ModelOption[]>> {
  const lists = await Promise.all(AGENT_IDS.map(modelsOf));
  return Object.fromEntries(AGENT_IDS.map((id, i) => [id, lists[i]])) as Record<AgentId, ModelOption[]>;
}

/**
 * Modèle et effort après un changement. Un effort demandé que le modèle n'accepte pas est refusé ;
 * un effort déjà en place qui ne convient plus au nouveau modèle revient à celui par défaut.
 */
export function choose(agent: Agent, change: { model?: string; effort?: string }, models: ModelOption[]): { model: string; effort: string } {
  let next = { model: change.model ?? agent.model, effort: change.effort ?? agent.effort };
  if (agent.id === 'gemini') next = splitGemini(next.model, next.effort);
  const known = models.find((m) => m.id === next.model);
  if (!next.effort || (known?.efforts ?? agent.efforts).includes(next.effort)) return next;
  if (change.effort) throw new HttpError(400, `${known?.name ?? agent.name} n’accepte pas ce niveau de réflexion.`);
  return { ...next, effort: '' };
}
