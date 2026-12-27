import { z } from 'zod';
import { POST as adopt } from '@/app/api/debates/[id]/adopt/route';
import { POST as createProblem } from '@/app/api/problems/route';
import { PATCH as patchProblem } from '@/app/api/problems/[id]/route';
import { PUT as putBody } from '@/app/api/problems/[id]/body/route';
import { POST as postMessage } from '@/app/api/problems/[id]/messages/route';
import { POST as createSolution } from '@/app/api/problems/[id]/solutions/route';
import { GET as search } from '@/app/api/search/route';
import { PATCH as patchSolution } from '@/app/api/solutions/[id]/route';
import { PUT as putVote } from '@/app/api/solutions/[id]/vote/route';
import { plainText } from '@/components/chat/serialize';
import { mentionedAgents, withMentions } from '../mentions.ts';
import {
  type Message, PRIORITIES, PROBLEM_STATUSES, type ProblemDetail, type SearchResults, SOLUTION_STATUSES, type Solution, type User, VOTE_VALUES,
} from '../types.ts';
import { get } from './db.ts';
import { HttpError, notFound } from './http.ts';
import { type PageNode, pageFromMarkdown, pageText } from './page-markdown.ts';
import { getDebate, getMessage, getProblem, getThread, listAgents, listMessages, listProblems, listUsers, nameOf, problemText } from './store.ts';

// Outils offerts à Claude Code et aux autres clients MCP. Chaque écriture passe par la route de l'app :
// mêmes règles, mêmes droits, mêmes évènements en direct. Ni membres ni réglages : rien ici n'y touche.

export interface Context {
  user: User;
  /** Adresse publique de l'app, pour donner des liens cliquables. */
  origin: string;
}

type Handler = (req: Request, ctx: { params: Promise<any> }) => Promise<Response>;
async function call<T>(handler: Handler, method: string, params: object, body?: unknown, query = ''): Promise<T> {
  const res = await handler(new Request(`http://agora/${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) }), { params: Promise.resolve(params) });
  const data = await res.json();
  if (!res.ok) throw new HttpError(res.status, data.error);
  return data as T;
}

/* ---------- Références et textes ---------- */

const problemRef = z.union([z.string(), z.number()]).describe('Numéro du problème (12 ou « #12 ») ou son identifiant');

function findProblem(ref: string | number, user: User): ProblemDetail {
  const n = /^#?(\d+)$/.exec(String(ref).trim())?.[1];
  const id = n ? get<{ id: string }>('SELECT id FROM problems WHERE number = ? AND archived_at IS NULL', Number(n))?.id : String(ref).trim();
  const problem = id ? getProblem(id, user.id) : null;
  if (!problem) throw notFound(`Le problème ${ref}`);
  return problem;
}

function findOwner(name: string | null | undefined, user: User): string | null | undefined {
  if (name === undefined || name === null) return name;
  if (/^(moi|me)$/i.test(name.trim())) return user.id;
  const low = name.trim().toLowerCase();
  const found = listUsers().filter((u) => u.status === 'active' && [u.name, u.email, u.name.split(' ')[0]].some((x) => x.toLowerCase() === low));
  if (found.length !== 1) throw new HttpError(400, `${found.length ? 'Plusieurs personnes correspondent' : 'Personne ne correspond'} à « ${name} ». Donnez son adresse.`);
  return found[0].id;
}

const when = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
const read = (text: string) => plainText(text, nameOf);

const showSolution = (s: Solution) => ({
  id: s.id, titre: s.title, statut: s.status, auteur: nameOf(s.authorId), resume: s.summary, pour: s.pros, contre: s.cons,
  ...(s.compromise && { compromis: s.compromise }),
  votes: s.votes.map((v) => `${nameOf(v.voterId)} : ${v.value}${v.comment ? `, ${v.comment}` : ''}`),
});

function showMessage(m: Message) {
  const d = m.debate;
  return {
    id: m.id, auteur: m.authorId === 'agents' ? 'Débat des agents' : nameOf(m.authorId), date: when(m.createdAt),
    ...(m.status !== 'done' && { etat: m.status }), ...(m.error && { erreur: m.error }), ...(m.round && { tour: m.round }),
    ...(d
      ? {
          debat: d.id, agents: d.agents.map(nameOf), avancement: d.status === 'running' ? `tour ${d.round} sur ${d.rounds}` : d.status,
          ...(d.consensus && {
            consensus: {
              issue: d.consensus.outcome, reponse: d.consensus.headline, texte: read(d.consensus.text), desaccords: d.consensus.disagreements,
              propositions: d.consensus.solutions.map((s, i) => ({
                numero: i + 1, titre: s.title, resume: s.summary, compromis: s.compromise, votes: s.votes.map((v) => `${nameOf(v.agent)} : ${v.value}`), dans_la_page: !!s.adoptedId,
              })),
            },
          }),
        }
      : { texte: m.deleted ? '(message supprimé)' : read(m.text) }),
    ...(m.thread && { reponses_dans_le_fil: m.thread.count }),
  };
}

const showProblem = (p: ProblemDetail, origin: string) => ({
  numero: p.number, titre: p.title, statut: p.status, priorite: p.priority, etiquettes: p.tags, responsable: p.ownerId && nameOf(p.ownerId), lien: `${origin}/p/${p.id}`,
});

const solutionInput = {
  titre: z.string(),
  resume: z.string().optional().describe('Markdown'),
  pour: z.array(z.string()).optional(),
  contre: z.array(z.string()).optional(),
  compromis: z.string().optional().describe('Ce sur quoi on cède pour que la solution passe'),
};
type SolutionArgs = { titre?: string; resume?: string; pour?: string[]; contre?: string[]; compromis?: string; statut?: Solution['status'] };
const toSolution = (s: SolutionArgs) => ({ title: s.titre, summary: s.resume, pros: s.pour, cons: s.contre, compromise: s.compromis, status: s.statut });

async function writeBody(p: ProblemDetail, md: string, replace: boolean) {
  const before = replace || !p.body ? [] : ((p.body as PageNode).content ?? []);
  const content = [...before, ...pageFromMarkdown(md)];
  await call(putBody, 'PUT', { id: p.id }, { body: { type: 'doc', content }, bodyText: pageText(content), bodyVersion: p.bodyVersion });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Une réponse d'agent est attendue quelque part dans le problème : la carte d'un débat n'est pas dans le fil du message qui l'a lancé. */
const isBusy = (problemId: string) => !!get(`SELECT 1 FROM messages WHERE problem_id = ? AND status IN ('pending', 'streaming') AND deleted_at IS NULL`, problemId);

/* ---------- Outils ---------- */

interface Tool {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject;
  readOnly?: boolean;
  run: (args: any, ctx: Context) => unknown;
}
const tool = <S extends z.ZodRawShape>(
  name: string, title: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: Context) => unknown, readOnly = false,
): Tool => ({ name, title, description, input: z.object(shape), run, readOnly });

const fields = {
  statut: z.enum(PROBLEM_STATUSES).optional(),
  priorite: z.enum(PRIORITIES).optional(),
  etiquettes: z.array(z.string()).optional(),
  icone: z.string().optional().describe('Un emoji'),
  responsable: z.string().nullable().optional().describe('Prénom, nom ou adresse d’un membre, « moi », ou null pour personne'),
};

export const TOOLS: Tool[] = [
  tool('lister_problemes', 'Lister les problèmes', 'Liste les problèmes d’Agora, du plus récemment modifié au plus ancien.', {
    statut: z.enum(PROBLEM_STATUSES).optional(),
  }, ({ statut }, { user, origin }) =>
    listProblems(user.id).filter((p) => !statut || p.status === statut).map((p) => ({
      numero: p.number, titre: p.title, statut: p.status, priorite: p.priority, etiquettes: p.tags, responsable: p.ownerId && nameOf(p.ownerId),
      solutions: p.solutionCount, messages: p.messageCount, modifie: when(p.updatedAt), lien: `${origin}/p/${p.id}`,
    })), true),

  tool('lire_probleme', 'Lire un problème', 'Rend la page complète d’un problème : texte, solutions avec leurs votes, décision et derniers messages.', { probleme: problemRef },
    ({ probleme }, { user, origin }) => {
      const p = findProblem(probleme, user);
      return { ...showProblem(p, origin), texte: problemText(p.id), decision: p.decision, solutions: p.solutions.map(showSolution), derniers_messages: listMessages(p.id, undefined, 15).map(showMessage) };
    }, true),

  tool('rechercher', 'Rechercher', 'Cherche dans les problèmes, les solutions et les messages. À faire avant de créer un problème, pour éviter un doublon.', { texte: z.string() },
    async ({ texte }) => {
      const r = await call<SearchResults>(search, 'GET', {}, undefined, `?q=${encodeURIComponent(texte)}`);
      const number = (id: string) => get<{ number: number }>('SELECT number FROM problems WHERE id = ?', id)?.number;
      return {
        problemes: r.problems.map((p) => ({ numero: number(p.id), titre: p.title, statut: p.status, extrait: p.excerpt })),
        solutions: r.solutions.map((s) => ({ id: s.id, titre: s.title, statut: s.status, probleme: number(s.problemId) })),
        messages: r.messages.map((m) => ({ id: m.id, auteur: nameOf(m.authorId), extrait: m.excerpt, probleme: number(m.problemId), fil: m.threadId })),
      };
    }, true),

  tool('creer_probleme', 'Créer un problème', 'Crée un problème, avec son texte et, si besoin, ses premières solutions. Le titre pose une question ou nomme ce qui bloque.', {
    titre: z.string().min(1), texte: z.string().optional().describe('Contexte, contraintes, ce qui a été essayé. Markdown : titres, listes, cases à cocher, citations, code'),
    ...fields, solutions: z.array(z.object(solutionInput)).optional(),
  }, async (a, { user, origin }) => {
    const ownerId = findOwner(a.responsable, user);
    const p = await call<ProblemDetail>(createProblem, 'POST', {}, { title: a.titre, icon: a.icone, status: a.statut, priority: a.priorite, tags: a.etiquettes, ownerId });
    if (a.texte?.trim()) await writeBody(p, a.texte, true);
    for (const s of a.solutions ?? []) await call(createSolution, 'POST', { id: p.id }, toSolution(s));
    return { cree: showProblem(getProblem(p.id, user.id)!, origin), solutions: a.solutions?.length ?? 0 };
  }),

  tool('modifier_probleme', 'Modifier un problème', 'Change les propriétés, la décision ou le texte d’un problème. Par défaut le texte est ajouté à la fin de la page ; « remplacer » efface l’ancien.', {
    probleme: problemRef, titre: z.string().optional(), ...fields, decision: z.string().optional().describe('Décision finale, markdown'),
    texte: z.string().optional().describe('Markdown'), mode_texte: z.enum(['ajouter', 'remplacer']).optional(),
  }, async (a, { user, origin }) => {
    const p = findProblem(a.probleme, user);
    const patch = { title: a.titre, icon: a.icone, status: a.statut, priority: a.priorite, tags: a.etiquettes, ownerId: findOwner(a.responsable, user), decision: a.decision };
    if (Object.values(patch).some((v) => v !== undefined)) await call(patchProblem, 'PATCH', { id: p.id }, patch);
    if (a.texte?.trim()) await writeBody(p, a.texte, a.mode_texte === 'remplacer');
    return { modifie: showProblem(getProblem(p.id, user.id)!, origin) };
  }),

  tool('ajouter_solution', 'Ajouter une solution', 'Ajoute une solution à un problème, avec ses arguments pour et contre et le compromis qu’elle demande.', { probleme: problemRef, ...solutionInput },
    async ({ probleme, ...s }, { user, origin }) => {
      const p = findProblem(probleme, user);
      return { ajoutee: showSolution(await call<Solution>(createSolution, 'POST', { id: p.id }, toSolution(s))), lien: `${origin}/p/${p.id}` };
    }),

  tool('modifier_solution', 'Modifier une solution', 'Change une solution. La passer à « retenue » marque le problème comme décidé.', {
    solution: z.string().describe('Identifiant de la solution, donné par lire_probleme'), ...solutionInput, titre: z.string().optional(), statut: z.enum(SOLUTION_STATUSES).optional(),
  }, async ({ solution, ...s }) => ({ modifiee: showSolution(await call<Solution>(patchSolution, 'PATCH', { id: solution }, toSolution(s))) })),

  tool('voter', 'Voter sur une solution', 'Vote au nom de la personne connectée. Ne voter que si elle l’a demandé.', {
    solution: z.string(), vote: z.enum(VOTE_VALUES).nullable().describe('null retire le vote'), commentaire: z.string().optional(),
  }, async ({ solution, vote, commentaire }) => {
    await call(putVote, 'PUT', { id: solution }, { value: vote, comment: commentaire });
    return { vote };
  }),

  tool('ecrire_message', 'Écrire dans la conversation',
    'Écrit un message au nom de la personne connectée. « @Claude », « @Codex », « @Muse » ou « @Gemini » demande une réponse à cet agent ; « @Agents » ou plusieurs agents lancent un débat, qui dure une à trois minutes et consomme les abonnements de la machine. « @Prénom » prévient un membre.', {
      probleme: problemRef, texte: z.string().min(1).describe('Markdown'), fil: z.string().optional().describe('Identifiant du message racine, pour répondre dans son fil'),
    }, async ({ probleme, texte, fil }, { user }) => {
      const p = findProblem(probleme, user);
      const agents = listAgents();
      const text = withMentions(texte, [...agents, ...listUsers().filter((u) => u.status === 'active')]);
      const m = await call<Message>(postMessage, 'POST', { id: p.id }, { text, threadId: fil ?? null });
      const called = mentionedAgents(text, agents.filter((a) => a.enabled).map((a) => a.id));
      return {
        envoye: m.id,
        ...(called.length && { sollicites: called.map(nameOf), suite: `Appelez lire_conversation avec probleme: ${p.number}${fil ? `, fil: "${fil}"` : ''} et attendre: true pour obtenir ${called.length > 1 ? 'le consensus' : 'la réponse'}.` }),
      };
    }),

  tool('lire_conversation', 'Lire la conversation',
    'Rend les derniers messages d’un problème, ou toutes les réponses d’un fil. Avec attendre, patiente jusqu’à 50 secondes que les agents aient fini ; si « en_cours » vaut encore true, rappelez l’outil.', {
      probleme: problemRef, fil: z.string().optional().describe('Identifiant du message racine : pour un débat, donne chaque prise de parole'), attendre: z.boolean().optional(),
      nombre: z.number().int().min(1).max(60).optional(),
    }, async ({ probleme, fil, attendre, nombre = 10 }, { user }) => {
      const p = findProblem(probleme, user);
      const load = () => {
        if (!fil) return listMessages(p.id, undefined, nombre);
        const t = getThread(fil);
        if (!t || t.root.problemId !== p.id) throw notFound('Ce fil');
        return [t.root, ...t.replies];
      };
      const end = Date.now() + 50_000;
      load(); // Un fil inconnu se dit tout de suite, pas après l'attente.
      while (attendre && isBusy(p.id) && Date.now() < end) await sleep(700);
      return { en_cours: isBusy(p.id), messages: load().map(showMessage) };
    }, true),

  tool('ajouter_proposition', 'Ajouter une proposition du débat', 'Ajoute à la page une solution proposée par le consensus d’un débat, avec les votes des agents.', {
    debat: z.string().describe('Identifiant du débat, donné par lire_conversation'), numero: z.number().int().min(1).describe('Numéro de la proposition'),
  }, async ({ debat, numero }) => {
    if (!getDebate(debat)) throw notFound('Ce débat');
    return { ajoutee: showSolution(await call<Solution>(adopt, 'POST', { id: debat }, { index: numero - 1 })) };
  }),
];

/* ---------- Protocole : JSON-RPC sur HTTP, sans état ---------- */

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS = `Agora est l’outil interne de l’équipe pour poser un problème, comparer ses solutions et le trancher, avec des débats entre agents (Claude, Codex, Muse, Gemini).
Avant de créer un problème, cherchez s’il existe déjà. Un problème se désigne par son numéro. Écrivez en français, court et concret, et donnez le lien de la page à la fin.
Ne lancez un débat ou un vote que si la personne le demande. Les agents passent par des comptes externes : n’y mettez jamais de donnée client.`;

const rpc = z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]).nullish(), method: z.string(), params: z.record(z.string(), z.unknown()).optional() });

/** Réponse JSON-RPC, ou null pour une notification, qui n'en attend pas. */
export async function handleRpc(message: unknown, ctx: Context): Promise<object | null> {
  const parsed = rpc.safeParse(message);
  if (!parsed.success) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Requête JSON-RPC invalide.' } };
  const { id, method, params = {} } = parsed.data;
  if (id === undefined || id === null) return null;
  const ok = (result: object) => ({ jsonrpc: '2.0', id, result });

  if (method === 'initialize') {
    const asked = String(params.protocolVersion);
    return ok({
      protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0], capabilities: { tools: {} },
      serverInfo: { name: 'agora', title: 'Agora', version: '1.0.0' }, instructions: INSTRUCTIONS,
    });
  }
  if (method === 'ping') return ok({});
  if (method === 'tools/list') {
    return ok({
      tools: TOOLS.map((t) => ({
        name: t.name, title: t.title, description: t.description, inputSchema: z.toJSONSchema(t.input, { io: 'input' }),
        annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false },
      })),
    });
  }
  if (method === 'tools/call') {
    const t = TOOLS.find((x) => x.name === params.name);
    if (!t) return { jsonrpc: '2.0', id, error: { code: -32602, message: `Outil inconnu : ${String(params.name)}` } };
    const say = (text: string, isError = false) => ok({ content: [{ type: 'text', text }], isError });
    const args = t.input.safeParse(params.arguments ?? {});
    if (!args.success) return say(`Paramètres invalides : ${args.error.issues.map((i) => `${i.path.join('.')} : ${i.message}`).join(' ; ')}`, true);
    try {
      return say(JSON.stringify(await t.run(args.data, ctx), null, 1));
    } catch (e) {
      if (e instanceof HttpError) return say(e.message, true);
      console.error('[agora] mcp', t.name, e);
      return say('Une erreur est survenue côté serveur. Réessayez.', true);
    }
  }
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Méthode inconnue : ${method}` } };
}
