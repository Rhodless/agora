import { all } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import { listAgents, listUsers } from '@/lib/server/store';
import { plainText } from '@/components/chat/serialize';
import { readableMentions } from '@/lib/mentions';
import type { SearchResults } from '@/lib/types';
import { bare, excerpt, matches, words } from './text';

const LIMIT = 8;
type Problem = Omit<SearchResults['problems'][number], 'excerpt'> & { body: string };
type Solution = SearchResults['solutions'][number] & { text: string };
type Message = Omit<SearchResults['messages'][number], 'excerpt'> & { text: string };

// ponytail: lecture complète à chaque recherche, instantanée jusqu'à quelques dizaines de milliers de messages. Passer à FTS5 au-delà.
export const GET = route({}, ({ req }): SearchResults => {
  const terms = words((new URL(req.url).searchParams.get('q') ?? '').slice(0, 200));
  if (!terms.length) return { problems: [], solutions: [], messages: [] };

  const names = new Map([...listUsers(), ...listAgents()].map((x) => [x.id as string, x.name]));
  const nameOf = (id: string) => names.get(id);

  const problems = all<Problem>('SELECT id, title, icon, status, body_text AS body FROM problems WHERE archived_at IS NULL ORDER BY updated_at DESC')
    .filter((p) => matches(`${p.title}\n${p.body}`, terms))
    // Le tri est stable : les titres d'abord, puis les plus récents.
    .sort((a, b) => Number(matches(b.title, terms)) - Number(matches(a.title, terms)))
    .slice(0, LIMIT)
    .map(({ body, ...p }) => ({ ...p, excerpt: excerpt(body, terms) }));

  const solutions = all<Solution>(
    `SELECT s.id, s.problem_id AS problemId, p.title AS problemTitle, s.title, s.status, s.summary || char(10) || s.compromise AS text
     FROM solutions s JOIN problems p ON p.id = s.problem_id WHERE p.archived_at IS NULL ORDER BY s.updated_at DESC`,
  )
    .filter((s) => matches(`${s.title}\n${s.text}`, terms))
    .slice(0, LIMIT)
    .map(({ text: _, ...s }) => s);

  const rows = all<Message>(
    `SELECT m.id, m.problem_id AS problemId, p.title AS problemTitle, m.thread_id AS threadId, m.author_kind AS authorKind,
       m.author_id AS authorId, m.text, m.created_at AS createdAt
     FROM messages m JOIN problems p ON p.id = m.problem_id
     WHERE p.archived_at IS NULL AND m.deleted_at IS NULL AND m.text != '' ORDER BY m.created_at DESC`,
  );
  // On cherche dans le texte tel qu'il se lit. L'analyse du markdown est lente : un tri grossier ne lui laisse que les messages probables.
  const bareTerms = terms.map(bare);
  const messages: SearchResults['messages'] = [];
  for (const { text, ...m } of rows) {
    if (messages.length === LIMIT) break;
    if (!matches(bare(readableMentions(text, nameOf)), bareTerms)) continue;
    const plain = plainText(text, nameOf);
    if (matches(plain, terms)) messages.push({ ...m, excerpt: excerpt(plain, terms) });
  }

  return { problems, solutions, messages };
});
