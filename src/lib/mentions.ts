import { AGENT_IDS, ALL_AGENTS, type AgentId } from './types.ts';

// Une mention s'écrit `<@id>` dans le texte d'un message : id d'agent, id d'utilisateur, ou `agents`.
const MENTION = /<@([A-Za-z0-9_-]+)>/g;

export function mentionIds(text: string): string[] {
  return [...new Set([...text.matchAll(MENTION)].map((m) => m[1]))];
}

/** Agents convoqués par un message, dans l'ordre d'AGENT_IDS. `@Agents` les prend tous. */
export function mentionedAgents(text: string, enabled: readonly AgentId[]): AgentId[] {
  const ids = mentionIds(text);
  const all = ids.includes(ALL_AGENTS);
  return AGENT_IDS.filter((id) => enabled.includes(id) && (all || ids.includes(id)));
}

/** Remplace les mentions par des noms lisibles (prompts, aperçus, notifications). */
export function readableMentions(text: string, nameOf: (id: string) => string | undefined): string {
  return text.replace(MENTION, (_, id: string) => `@${id === ALL_AGENTS ? 'Agents' : (nameOf(id) ?? 'inconnu')}`);
}

/** « @Claude », « @Agents », « @Hugo » deviennent de vraies mentions. Un prénom porté par deux personnes reste du texte. */
export function withMentions(text: string, people: { id: string; name: string }[]): string {
  const names = new Map<string, string | null>([['agents', 'agents']]);
  for (const p of people) {
    for (const n of new Set([p.name, p.name.split(' ')[0]].map((x) => x.toLowerCase()))) names.set(n, names.has(n) ? null : p.id);
  }
  const known = [...names.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return text.replace(new RegExp(`(?<![\\p{L}\\d<@._-])@(${known.join('|')})(?![\\p{L}\\d_-])`, 'giu'), (all, n: string) => {
    const id = names.get(n.toLowerCase());
    return id ? `<@${id}>` : all;
  });
}
