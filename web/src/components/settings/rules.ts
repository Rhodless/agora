import type { Agent, Limit, Model, NewAgent, Provider, Vendor } from '../../lib/types.gen.ts';

/** The names people already use for the models of these companies. */
const FAMILY: Partial<Record<Vendor, string>> = {
  anthropic: 'Claude',
  openai: 'GPT',
  google: 'Gemini',
  meta: 'Muse',
  xai: 'Grok',
  mistral: 'Mistral',
};

/** OpenRouter writes the company before the name: "MoonshotAI: Kimi K3". */
function companyAndName(m: Model): [company: string, name: string] {
  const at = m.name.indexOf(': ');
  return at < 0 ? ['', m.name] : [m.name.slice(0, at), m.name.slice(at + 2)];
}

/** Its models can be asked, or soon: `unchecked` is the first minute, `limited` waits for its quota. */
export const works = (p: Provider) => p.state === 'ok' || p.state === 'limited' || p.state === 'unchecked';

/** The model that answers. `null`: the one that the plan or the API recommends. */
export const modelOf = (p: Provider, id: string | null) => p.models.find((m) => m.id === (id ?? p.defaultModel));

/** Its name as people say it, or its id when it is not in the list. */
export function modelName(p: Provider, id: string | null): string | null {
  const known = modelOf(p, id);
  return known ? companyAndName(known)[1] : (id ?? p.defaultModel);
}

/** The plan as people call it: "Claude Max", "ChatGPT Plus". Until its tool says which one it is: "Claude", "ChatGPT". */
export const planName = ({ vendor, plan, label }: Provider) =>
  vendor === 'openai' ? `ChatGPT ${plan ?? ''}`.trim() : (plan ?? FAMILY[vendor] ?? label);

/** The models to choose from: those without a company, then company by company, then the older versions (`null`). */
export function modelGroups(models: Model[]): { company: string | null; models: { id: string; name: string }[] }[] {
  const groups = new Map<string | null, { id: string; name: string }[]>();
  for (const m of models) {
    const [company, name] = companyAndName(m);
    const key = m.legacy ? null : company;
    groups.set(key, [...(groups.get(key) ?? []), { id: m.id, name }]);
  }
  return [...groups]
    .map(([company, found]) => ({ company, models: found }))
    .sort((a, b) => Number(a.company === null) - Number(b.company === null) || a.company!.localeCompare(b.company!));
}

/** The first of these names that is free, else the last one with a number. Two models cannot have the same name. */
function freeName(taken: string[], ...names: string[]): string {
  const free = (name: string) => !taken.some((t) => t.toLowerCase() === name.toLowerCase());
  const short = names.map((n) => n.slice(0, 36)); // 40 characters at most, with its number.
  const found = short.find(free);
  if (found) return found;
  let n = 2;
  while (!free(`${short.at(-1)} (${n})`)) n++;
  return `${short.at(-1)} (${n})`;
}

/**
 * One more model through this plan or key. Nothing to fill in: the first one is what its company recommends, the next
 * one is another of its models. `agents`: those in the list.
 */
export function newAgent(p: Provider, agents: Agent[]): NewAgent {
  const used = agents.filter((a) => a.providerId === p.id).map((a) => a.model ?? p.defaultModel);
  const model = used.length ? (p.models.find((m) => !m.legacy && !used.includes(m.id))?.id ?? null) : null;
  const names = [FAMILY[p.vendor], modelName(p, model)].filter((n) => n != null);
  const taken = agents.map((a) => a.name);
  return { name: freeName(taken, ...(names.length ? names : [p.label])), providerId: p.id, model, effort: null };
}

/**
 * What to change for `agent` to use another model. "Claude" stays Claude, but "Sonnet 5.6" cannot speak for Opus. It
 * thinks as much as before, if the other model can.
 */
export function withModel(agent: Agent, p: Provider, model: string | null, agents: Agent[]) {
  const next = modelOf(p, model);
  const level = agent.effort ?? modelOf(p, agent.model)?.defaultEffort;
  const effort = level && level !== next?.defaultEffort && next?.efforts.includes(level) ? level : null;
  const name = modelName(p, model);
  const before = modelName(p, agent.model);
  const follows = !FAMILY[p.vendor] || (before && agent.name.startsWith(before.slice(0, 36)));
  if (!name || !follows) return { model, effort };
  const taken = agents.filter((a) => a.id !== agent.id).map((a) => a.name);
  return { model, effort, name: freeName(taken, name) };
}

/** The window of the plan that will run out first. */
export const tightest = (limits: Limit[]): Limit | undefined =>
  limits.toSorted((a, b) => b.usedPercent - a.usedPercent)[0];

/** A window in the largest unit that keeps it whole: 300 minutes are 5 hours, 10080 a week. */
export function windowOf(minutes: number | null): { unit: 'weeks' | 'days' | 'hours' | 'other'; count: number } {
  const units = { weeks: 10_080, days: 1440, hours: 60 };
  for (const unit of ['weeks', 'days', 'hours'] as const)
    if (minutes && minutes % units[unit] === 0) return { unit, count: minutes / units[unit] };
  return { unit: 'other', count: 1 };
}

/** When every window that is used up has opened again. `null`: nobody said. */
export function backAt(limits: Limit[], now: number): number | null {
  const full = limits.filter((l) => l.usedPercent >= 100).map((l) => l.resetsAt ?? 0);
  return full.length && full.every((at) => at > now) ? Math.max(...full) : null;
}
