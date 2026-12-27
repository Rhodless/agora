import { z } from 'zod';
import { plainText } from '../../../components/chat/serialize.ts';
import { mentionedAgents, mentionIds } from '../../mentions.ts';
import { AGENT_IDS, type AgentId, type Consensus, VOTE_VALUES } from '../../types.ts';

/** Qui parle après ce message : aucun, un seul (réponse) ou plusieurs (débat). `off` : appelés par leur nom mais désactivés. */
export function convene(text: string, enabled: readonly AgentId[]): { called: AgentId[]; off: AgentId[] } {
  const ids = mentionIds(text);
  return { called: mentionedAgents(text, enabled), off: AGENT_IDS.filter((id) => ids.includes(id) && !enabled.includes(id)) };
}

const line = z.string().trim();
/** Affiché tel quel, sans rendu markdown : un modèle y met parfois des accents graves ou du gras. */
const plain = (md: string) => plainText(md, (id) => id);
const lines = z.array(line).default([]).transform((l) => l.filter(Boolean));
const schema = z.object({
  outcome: z.enum(['accord', 'compromis', 'desaccord']),
  headline: line.min(1).transform(plain),
  text: line.min(1),
  disagreements: lines,
  solutions: z
    .array(
      z.object({
        title: line.min(1).transform(plain),
        summary: line.min(1),
        pros: lines,
        cons: lines,
        compromise: line.default(''),
        votes: z.array(z.object({ agent: line.toLowerCase(), value: z.enum(VOTE_VALUES), comment: line.default('').transform(plain) })),
      }),
    )
    .min(1)
    .max(4),
});

/** Objets JSON équilibrés du texte, du premier au dernier, même entourés de phrases ou de barrières de code. */
function* objects(raw: string): Generator<unknown> {
  let tries = 0;
  for (let start = raw.indexOf('{'); start >= 0 && tries < 40; start = raw.indexOf('{', start + 1), tries++) {
    let depth = 0;
    let inString = false;
    let json = '';
    for (let i = start; i < raw.length; i++) {
      const c = raw[i];
      // Un retour à la ligne brut dans une chaîne est la faute la plus fréquente des modèles : on l'échappe.
      json += inString && c < ' ' ? JSON.stringify(c).slice(1, -1) : c;
      if (inString) {
        if (c === '\\') json += raw[++i] ?? '';
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        try {
          yield JSON.parse(json);
        } catch {
          // Accolade de prose ou JSON abîmé : on essaie à partir de la suivante.
        }
        break;
      }
    }
  }
}

/** Lit le consensus rendu par un agent. L'erreur levée est rédigée pour lui être renvoyée. */
export function parseConsensus(raw: string, agents: AgentId[]): Consensus {
  const found = [...objects(raw)].find((o) => typeof o === 'object' && o !== null && 'outcome' in o);
  if (!found) throw new Error('Aucun objet JSON lisible avec la clé "outcome".');
  const parsed = schema.safeParse(found);
  if (!parsed.success) throw new Error(z.prettifyError(parsed.error));
  const solutions = parsed.data.solutions.map((s) => ({
    ...s,
    adoptedId: null,
    votes: agents.map((agent) => {
      const vote = s.votes.find((v) => v.agent === agent);
      if (!vote) throw new Error(`Solution « ${s.title} » : il manque le vote de "${agent}". Il faut un vote par agent : ${agents.join(', ')}.`);
      return { ...vote, agent };
    }),
  }));
  // Une solution que tous refusent n'a pas à être proposée à l'équipe.
  return { ...parsed.data, solutions: solutions.filter((s) => s.votes.some((v) => v.value !== 'refuse')) };
}
