import type { NewAgent, Provider, SetupStage, Vendor } from '../../lib/types.gen.ts';
import { freeName } from '../models/util.ts';
import { domainOf, isPublicDomain, readDomain } from '../settings/rules.ts';

// Pure rules of the guided setup: relative imports, tested with `node --test`.

/** Before anyone owns the instance: nothing is saved, everything can be changed. */
const OWNER = ['language', 'how', 'who'] as const;
/** The owner is signed in: each step saves what it holds. */
const CONFIGURE = ['mail', 'models', 'agents', 'debates', 'first'] as const;
export type Step = (typeof OWNER)[number] | (typeof CONFIGURE)[number];

/** Someone alone has no one to write to: no mail server to set. */
export const pathOf = (team: boolean): Step[] => [...OWNER, ...CONFIGURE.filter((s) => team || s !== 'mail')];

const reachable = (stage: SetupStage): readonly Step[] => (stage === 'owner' ? OWNER : CONFIGURE);

/** The step asked for by the address, when the setup is there. Nobody comes back before the owner, or goes past it without one. */
export const stepAt = (wanted: string | null, stage: SetupStage, team: boolean): Step | null =>
  pathOf(team).find((s) => s === wanted && reachable(stage).includes(s)) ?? (stage === 'owner' ? 'language' : null);

/** Where to come back when the address says nothing: the furthest step the server has a trace of. */
export const resumeAt = (kept: { team: boolean; mail: boolean; agents: boolean; context: boolean }): Step =>
  kept.context ? 'first' : kept.agents ? 'agents' : kept.team && !kept.mail ? 'mail' : 'models';

export function around(step: Step, stage: SetupStage, team: boolean): { back: Step | null; next: Step | null; index: number; total: number } {
  const path = pathOf(team);
  const index = path.indexOf(step);
  const before = path[index - 1];
  return { back: before && reachable(stage).includes(before) ? before : null, next: path[index + 1] ?? null, index, total: path.length };
}

/** The code itself, or the whole link printed by the server. */
export function readSetupToken(raw: string): string {
  const text = raw.trim();
  const query = text.split('?')[1]?.split('#')[0];
  return (query && new URLSearchParams(query).get('token')) || text;
}

/** What an address says about a company: `ana@acme.com` gives its domain and a first name for the workspace. */
export function companyOf(email: string): { domain: string; workspace: string } {
  const domain = email.includes('@') ? readDomain(domainOf(email.trim())) : null;
  if (!domain || isPublicDomain(domain)) return { domain: '', workspace: '' };
  const name = domain.split('.')[0];
  return { domain, workspace: name[0].toUpperCase() + name.slice(1) };
}

/** Names people already use for these models. The others go by the label of their provider. */
const FAMILY: Partial<Record<Vendor, string>> = { anthropic: 'Claude', openai: 'GPT', google: 'Gemini', meta: 'Muse', xai: 'Grok', mistral: 'Mistral' };

/** One agent per provider that answers, on its default model. */
export function proposeAgents(providers: Provider[]): NewAgent[] {
  const agents: NewAgent[] = [];
  for (const p of providers.filter((p) => p.state === 'ok')) {
    const name = freeName(agents.map((a) => a.name), FAMILY[p.vendor] ?? p.label, p.label);
    agents.push({ name, providerId: p.id, model: null, effort: null, instructions: '' });
  }
  return agents;
}

/* The example debate: three agents, three rounds, then the consensus. */

export const SPEAKERS = 3;
export const ROUNDS = 3;
/** One moment of the example. `round` 0 to 2, then 3 for the consensus; `said`: how many agents have spoken in it. */
export interface Beat {
  round: number;
  said: number;
  /** Time on screen, in milliseconds. */
  ms: number;
}
export const BEATS: Beat[] = [
  ...Array.from({ length: ROUNDS }, (_, round) => [
    { round, said: 0, ms: 900 },
    { round, said: 1, ms: 900 },
    { round, said: 2, ms: 900 },
    { round, said: SPEAKERS, ms: 3200 },
  ]).flat(),
  { round: ROUNDS, said: SPEAKERS, ms: 0 },
];
/** The moment when a round is complete. */
export const endOf = (round: number) => BEATS.findLastIndex((b) => b.round === round);
