import { AGENT_IDS, ALL_AGENTS, type AgentId } from './types.ts';

// Une mention s'écrit `<@id>` dans le texte d'un message : id d'agent, id d'utilisateur, ou `agents`.
export const MENTION = /<@([A-Za-z0-9_-]+)>/g;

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
