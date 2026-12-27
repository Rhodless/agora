import { type Agent, ALL_AGENTS } from './types.ts';

// A mention is written `<@id>` in a message: a user id, an agent id, or `agents`.
const MENTION = /<@([A-Za-z0-9_-]+)>/g;

export const mentionIds = (text: string): string[] => [...new Set([...text.matchAll(MENTION)].map((m) => m[1]))];

/** Agents a message summons. `@Agents` takes those that can answer; a mention by name always counts. Mirrors the server's rule. */
export function mentionedAgents(text: string, agents: readonly Agent[]): Agent[] {
  const ids = mentionIds(text);
  const all = ids.includes(ALL_AGENTS);
  return agents.filter((a) => !a.deleted && a.enabled && (ids.includes(a.id) || (all && a.available)));
}

/** Mentions become readable names, for previews and copies. */
export function readableMentions(text: string, nameOf: (id: string) => string | undefined): string {
  return text.replace(MENTION, (_, id: string) => `@${nameOf(id) ?? '?'}`);
}
