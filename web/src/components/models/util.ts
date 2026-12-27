import { fold } from '../../lib/fold.ts';
import type { Access, Agent, Limit, Model, Provider, ProviderState } from '../../lib/types.gen.ts';

/** The state of a provider in words the reader can act on. Everything that says "up or down" goes through here. */
type Standing =
  | { key: 'ready'; count: number }
  | {
      key: 'readyBare' | 'limited' | 'signedOut' | 'keyRefused' | 'keyNeeded' | 'missing' | 'unreachable' | 'unchecked';
    }
  | { key: 'limitedUntil' | 'limitedUntilToday'; at: number };

export function standing(
  p: Pick<Provider, 'state' | 'access' | 'keyHint' | 'models' | 'limits'>,
  now = Date.now(),
): Standing {
  switch (p.state) {
    case 'ok':
      return p.models.length ? { key: 'ready', count: p.models.length } : { key: 'readyBare' };
    case 'limited': {
      const at = backAt(p.limits, now);
      return at === null
        ? { key: 'limited' }
        : {
            key: new Date(at).toDateString() === new Date(now).toDateString() ? 'limitedUntilToday' : 'limitedUntil',
            at,
          };
    }
    case 'signed_out':
      return { key: p.access !== 'api_key' ? 'signedOut' : p.keyHint ? 'keyRefused' : 'keyNeeded' };
    default:
      return { key: p.state };
  }
}

const ORDER: Record<ProviderState, number> = {
  ok: 0,
  limited: 1,
  unchecked: 2,
  signed_out: 3,
  unreachable: 4,
  missing: 5,
};
/** What works first, then what one gesture repairs. */
export const byState = <P extends Pick<Provider, 'state'>>(list: P[]): P[] =>
  [...list].sort((a, b) => ORDER[a.state] - ORDER[b.state]);

/**
 * The way to reach models offered first: a tool that answers, or may still, then the keys already there, then a tool to
 * sign in.
 */
export function wayIn(list: Pick<Provider, 'access' | 'state'>[]): Access {
  const tool = (...states: ProviderState[]) =>
    list.some((p) => p.access === 'subscription' && states.includes(p.state));
  if (tool('ok', 'limited', 'unchecked')) return 'subscription';
  if (list.some((p) => p.access === 'api_key')) return 'api_key';
  return tool('signed_out', 'unreachable') ? 'subscription' : 'api_key';
}

/** An API without a default model has to be told which one. A command line tool knows its own. */
export const needsModel = (p: Pick<Provider, 'access' | 'defaultModel'> | undefined) =>
  p?.access === 'api_key' && !p.defaultModel;

/** The same list with one item in another place. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** When every used-up window has reopened, or `null` when nobody said. */
export function backAt(limits: Limit[], now = Date.now()): number | null {
  const full = limits.filter((l) => l.usedPercent >= 100).map((l) => l.resetsAt);
  return full.length && full.every((at) => at !== null && at > now) ? Math.max(...(full as number[])) : null;
}

/** A window in the largest unit that keeps it whole: 300 is 5 hours, 10080 a week. */
export function windowOf(minutes: number | null): {
  unit: 'total' | 'minutes' | 'hours' | 'days' | 'weeks';
  count: number;
} {
  if (!minutes) return { unit: 'total', count: 1 };
  for (const [unit, size] of [
    ['weeks', 10_080],
    ['days', 1440],
    ['hours', 60],
  ] as const)
    if (minutes % size === 0) return { unit, count: minutes / size };
  return { unit: 'minutes', count: minutes };
}

/** The model an agent really uses, when the provider describes it. */
export const modelOf = (p: Provider | undefined, id: string | null): Model | undefined =>
  p?.models.find((m) => m.id === (id ?? p.defaultModel));

/** Reasoning levels to offer: those of the model, or every level of the provider for an id typed by hand. */
export const effortsOf = (p: Provider | undefined, id: string | null): string[] => (modelOf(p, id) ?? p)?.efforts ?? [];

/**
 * Models matching every word, current ones first. A match in the name or the id comes before one in the description.
 */
export function findModels(models: Model[], query: string): Model[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  const rank = (m: Model) => {
    const named = fold(`${m.name} ${m.id}`);
    const all = `${named} ${fold(m.description)}`;
    if (!words.every((w) => all.includes(w))) return -1;
    return (m.legacy ? 2 : 0) + (words.every((w) => named.includes(w)) ? 0 : 1);
  };
  return models
    .map((m) => ({ m, r: rank(m) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r)
    .map((x) => x.m);
}

/** Text to offer as an exact id, or `null`: empty, already in the list, or not an id. The server has the last word. */
export function typedId(models: Model[], query: string): string | null {
  const id = query.trim();
  return id && !/\s/.test(id) && !id.startsWith('-') && !models.some((m) => m.id === id) ? id : null;
}

/**
 * The line Enter takes before any arrow: the current choice, or while searching the model with that exact id, else the
 * first one found. Never the text itself while a model matches: "hai" means Haiku.
 */
export const startLine = (lines: { id: string | null; typed?: boolean }[], query: string, value: string | null) =>
  Math.max(
    0,
    lines.findIndex((l) => !l.typed && l.id === (query.trim() || value)),
  );

/**
 * First free name among the proposals, else the first one numbered. Two agents with one name cannot be told apart in a
 * mention.
 */
export function freeName(taken: string[], ...proposals: string[]): string {
  const used = new Set(taken.map(fold));
  const free = proposals.find((n) => n && !used.has(fold(n)));
  if (free) return free;
  const base = proposals.find(Boolean) ?? '';
  let n = 2;
  while (used.has(fold(`${base} ${n}`))) n++;
  return base && `${base} ${n}`;
}

export type Step = { kind: 'position' | 'critique' | 'convergence'; from: number; to: number };

/** What happens in each round. The first is always blind, the last always converges, those between always disagree. */
export function stepsOf(rounds: number): Step[] {
  const steps: Step[] = [{ kind: 'position', from: 1, to: 1 }];
  if (rounds > 2) steps.push({ kind: 'critique', from: 2, to: rounds - 1 });
  if (rounds > 1) steps.push({ kind: 'convergence', from: rounds, to: rounds });
  return steps;
}

/** Everyone speaks in each round, then one agent writes the consensus. */
export const callsOf = (agents: number, rounds: number) => agents * rounds + 1;

export const alive = (agents: Agent[]) => agents.filter((a) => !a.deleted).sort((a, b) => a.position - b.position);
