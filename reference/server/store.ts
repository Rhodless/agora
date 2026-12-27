import { plainText } from '../../components/chat/serialize.ts';
import { mentionIds, readableMentions } from '../mentions.ts';
import {
  AGENT_IDS,
  type ActorKind,
  type Agent,
  type AgentId,
  type Debate,
  type Message,
  type MessageKind,
  type MessageStatus,
  type NotificationKind,
  type ProblemDetail,
  type ProblemSummary,
  type Settings,
  type Solution,
  type User,
  type Vote,
} from '../types.ts';
import { toUser, type UserRow } from './auth.ts';
import { emit } from './bus.ts';
import { all, get, newId, run } from './db.ts';
import { splitGemini } from './engine/adapters.ts';

// Lecture et écriture partagées par les routes et par le moteur d'agents. Toute écriture émet l'évènement qui va avec.

/* ---------- Personnes, agents, réglages ---------- */

export const listUsers = (): User[] => all<UserRow>('SELECT * FROM users ORDER BY created_at').map(toUser);

/** `efforts` : ceux du CLI, quand le modèle choisi n'est pas au catalogue (voir engine/models). */
export const AGENT_INFO: Record<AgentId, { name: string; vendor: string; efforts: string[] }> = {
  claude: { name: 'Claude', vendor: 'Anthropic, abonnement Claude', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  codex: { name: 'Codex', vendor: 'OpenAI, abonnement ChatGPT', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
  muse: { name: 'Muse', vendor: 'Meta, compte Muse', efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'ultra'] },
  gemini: { name: 'Gemini', vendor: 'Google, abonnement Antigravity', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] },
};

interface AgentRow {
  id: AgentId;
  enabled: number;
  model: string;
  effort: string;
  timeout_s: number;
  instructions: string;
  last_check_at: number | null;
  last_check_ok: number | null;
  last_check_error: string | null;
}

export function listAgents(): Agent[] {
  const rows = new Map(all<AgentRow>('SELECT * FROM agents').map((r) => [r.id, r]));
  return AGENT_IDS.flatMap((id) => {
    const r = rows.get(id);
    if (!r) return [];
    return {
      id,
      ...AGENT_INFO[id],
      enabled: !!r.enabled,
      // Un nom Gemini complet enregistré avant le catalogue porte son effort : la page et les appels le lisent séparé.
      ...(id === 'gemini' ? splitGemini(r.model, r.effort) : { model: r.model, effort: r.effort }),
      timeoutS: r.timeout_s,
      instructions: r.instructions,
      lastCheckAt: r.last_check_at,
      lastCheckOk: r.last_check_ok === null ? null : !!r.last_check_ok,
      lastCheckError: r.last_check_error,
    };
  });
}

export function getSettings(): Settings {
  const s = Object.fromEntries(all<{ key: string; value: string }>('SELECT * FROM settings').map((r) => [r.key, r.value]));
  return { debateRounds: Number(s.debateRounds), synthesizer: s.synthesizer as AgentId, context: s.context };
}

/** Nom affichable d'un utilisateur ou d'un agent. */
export function nameOf(id: string): string | undefined {
  if (id in AGENT_INFO) return AGENT_INFO[id as AgentId].name;
  return get<{ name: string }>('SELECT name FROM users WHERE id = ?', id)?.name;
}

export const readable = (text: string) => readableMentions(text, nameOf);

/* ---------- Problèmes et solutions ---------- */

interface SummaryRow {
  id: string;
  number: number;
  title: string;
  icon: string;
  status: ProblemSummary['status'];
  priority: ProblemSummary['priority'];
  tags: string;
  owner_id: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
  solution_count: number;
  message_count: number;
  favorite: number;
  unread: number;
  busy: number;
}
interface ProblemRow extends SummaryRow {
  body: string | null;
  body_version: number;
  decision: string;
  decided_at: number | null;
}

// Un message d'agent est créé avant sa réponse : il compte comme non lu à nouveau quand elle se termine.
const problemSelect = (columns: string) => `
SELECT ${columns},
  (SELECT count(*) FROM solutions s WHERE s.problem_id = p.id) AS solution_count,
  (SELECT count(*) FROM messages m WHERE m.problem_id = p.id AND m.deleted_at IS NULL) AS message_count,
  EXISTS (SELECT 1 FROM favorites f WHERE f.problem_id = p.id AND f.user_id = :user) AS favorite,
  EXISTS (SELECT 1 FROM messages m WHERE m.problem_id = p.id AND m.deleted_at IS NULL AND m.author_id != :user
    AND max(m.created_at, coalesce(m.done_at, 0)) > coalesce((SELECT read_at FROM reads r WHERE r.problem_id = p.id AND r.user_id = :user), 0)) AS unread,
  EXISTS (SELECT 1 FROM messages m WHERE m.problem_id = p.id AND m.deleted_at IS NULL AND m.status IN ('pending', 'streaming')) AS busy
FROM problems p WHERE p.archived_at IS NULL`;

const toSummary = (r: SummaryRow): ProblemSummary => ({
  id: r.id,
  number: r.number,
  title: r.title,
  icon: r.icon,
  status: r.status,
  priority: r.priority,
  tags: JSON.parse(r.tags),
  ownerId: r.owner_id,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  solutionCount: r.solution_count,
  messageCount: r.message_count,
  favorite: !!r.favorite,
  unread: !!r.unread,
  busy: !!r.busy,
});

const bind = (sql: string, userId: string) => sql.replaceAll(':user', `'${userId.replace(/[^A-Za-z0-9_-]/g, '')}'`);

// Sans le corps des pages : la liste est relue par chaque onglet à chaque évènement.
const SUMMARY = 'id number title icon status priority tags owner_id created_by created_at updated_at'.split(' ').map((c) => `p.${c}`).join(', ');

export const listProblems = (userId: string): ProblemSummary[] =>
  all<SummaryRow>(`${bind(problemSelect(SUMMARY), userId)} ORDER BY p.updated_at DESC`).map(toSummary);

export function getProblem(id: string, userId = ''): ProblemDetail | null {
  const r = get<ProblemRow>(`${bind(problemSelect('p.*'), userId)} AND p.id = ?`, id);
  if (!r) return null;
  return {
    ...toSummary(r),
    body: r.body ? JSON.parse(r.body) : null,
    bodyVersion: r.body_version,
    decision: r.decision,
    decidedAt: r.decided_at,
    solutions: listSolutions(id),
  };
}

/** Texte brut de la page, pour les prompts et la recherche. */
export const problemText = (id: string) => get<{ body_text: string }>('SELECT body_text FROM problems WHERE id = ?', id)?.body_text ?? '';

/** Marque la page comme modifiée et prévient les clients (page ouverte + listes). */
export function touchProblem(id: string) {
  run('UPDATE problems SET updated_at = ? WHERE id = ?', Date.now(), id);
  emit({ type: 'problem', id });
  emit({ type: 'problems' });
}

interface SolutionRow {
  id: string;
  problem_id: string;
  title: string;
  summary: string;
  pros: string;
  cons: string;
  compromise: string;
  status: Solution['status'];
  author_kind: 'user' | 'agent';
  author_id: string;
  debate_id: string | null;
  position: number;
  created_at: number;
  updated_at: number;
}

export function listSolutions(problemId: string): Solution[] {
  const votes = all<{ solution_id: string; voter_kind: Vote['voterKind']; voter_id: string; value: Vote['value']; comment: string; created_at: number }>(
    'SELECT v.* FROM votes v JOIN solutions s ON s.id = v.solution_id WHERE s.problem_id = ? ORDER BY v.created_at',
    problemId,
  );
  return all<SolutionRow>('SELECT * FROM solutions WHERE problem_id = ? ORDER BY position, created_at', problemId).map((r) => ({
    id: r.id,
    problemId: r.problem_id,
    title: r.title,
    summary: r.summary,
    pros: JSON.parse(r.pros),
    cons: JSON.parse(r.cons),
    compromise: r.compromise,
    status: r.status,
    authorKind: r.author_kind,
    authorId: r.author_id,
    debateId: r.debate_id,
    position: r.position,
    votes: votes
      .filter((v) => v.solution_id === r.id)
      .map((v) => ({ voterKind: v.voter_kind, voterId: v.voter_id, value: v.value, comment: v.comment, createdAt: v.created_at })),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

/* ---------- Débats ---------- */

interface DebateRow {
  id: string;
  problem_id: string;
  message_id: string;
  question: string;
  agents: string;
  rounds: number;
  round: number;
  status: Debate['status'];
  synthesizer: AgentId;
  consensus: string | null;
  error: string | null;
  started_by: string;
  created_at: number;
}

export function getDebate(id: string): Debate | null {
  const r = get<DebateRow>('SELECT * FROM debates WHERE id = ?', id);
  return r
    ? {
        id: r.id,
        problemId: r.problem_id,
        messageId: r.message_id,
        question: r.question,
        agents: JSON.parse(r.agents),
        rounds: r.rounds,
        round: r.round,
        status: r.status,
        synthesizer: r.synthesizer,
        consensus: r.consensus ? JSON.parse(r.consensus) : null,
        error: r.error,
        startedBy: r.started_by,
        createdAt: r.created_at,
      }
    : null;
}

/* ---------- Messages ---------- */

interface MessageRow {
  id: string;
  problem_id: string;
  thread_id: string | null;
  author_kind: ActorKind;
  author_id: string;
  kind: MessageKind;
  status: MessageStatus;
  text: string;
  error: string | null;
  round: number | null;
  debate_id: string | null;
  reply_to: string | null;
  created_at: number;
  edited_at: number | null;
  deleted_at: number | null;
}

function toMessage(r: MessageRow): Message {
  const reactions = new Map<string, string[]>();
  for (const x of all<{ emoji: string; user_id: string }>('SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at', r.id))
    reactions.set(x.emoji, [...(reactions.get(x.emoji) ?? []), x.user_id]);
  const count = r.thread_id
    ? undefined
    : get<{ n: number; last: number }>('SELECT count(*) AS n, max(created_at) AS last FROM messages WHERE thread_id = ? AND deleted_at IS NULL', r.id);
  return {
    id: r.id,
    problemId: r.problem_id,
    threadId: r.thread_id,
    authorKind: r.author_kind,
    authorId: r.author_id,
    kind: r.kind,
    status: r.status,
    text: r.deleted_at ? '' : r.text,
    error: r.error,
    round: r.round,
    debate: r.kind === 'debate' && r.debate_id ? getDebate(r.debate_id) : null,
    replyTo: r.reply_to,
    reactions: [...reactions].map(([emoji, userIds]) => ({ emoji, userIds })),
    thread: count?.n
      ? {
          count: count.n,
          lastAt: count.last,
          participants: all<{ kind: ActorKind; id: string }>(
            `SELECT author_kind AS kind, author_id AS id FROM messages WHERE thread_id = ? AND deleted_at IS NULL
             GROUP BY author_kind, author_id ORDER BY min(created_at) LIMIT 6`,
            r.id,
          ).map((p) => ({ kind: p.kind, id: p.id })),
        }
      : null,
    createdAt: r.created_at,
    editedAt: r.edited_at,
    deleted: !!r.deleted_at,
  };
}

export function getMessage(id: string): Message | null {
  const r = get<MessageRow>('SELECT * FROM messages WHERE id = ?', id);
  return r ? toMessage(r) : null;
}

/** Conversation principale, du plus ancien au plus récent. Un message supprimé n'est gardé que s'il porte un fil. */
export function listMessages(problemId: string, before = Number.MAX_SAFE_INTEGER, limit = 60): Message[] {
  return all<MessageRow>(
    `SELECT * FROM messages m WHERE problem_id = ? AND thread_id IS NULL AND created_at < ?
       AND (deleted_at IS NULL OR EXISTS (SELECT 1 FROM messages c WHERE c.thread_id = m.id AND c.deleted_at IS NULL))
     ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    problemId,
    before,
    limit,
  )
    .reverse()
    .map(toMessage);
}

export function getThread(rootId: string): { root: Message; replies: Message[] } | null {
  const root = getMessage(rootId);
  if (!root || root.threadId) return null;
  return {
    root,
    replies: all<MessageRow>('SELECT * FROM messages WHERE thread_id = ? AND deleted_at IS NULL ORDER BY created_at, rowid', rootId).map(toMessage),
  };
}

/** Diffuse l'état courant d'un message, et celui de la racine de son fil (compteur, participants). */
export function emitMessage(id: string) {
  const message = getMessage(id);
  if (!message) return;
  emit({ type: 'message', message });
  if (message.threadId) {
    const root = getMessage(message.threadId);
    if (root) emit({ type: 'message', message: root });
  }
}

export function insertMessage(m: {
  problemId: string;
  threadId?: string | null;
  authorKind: ActorKind;
  authorId: string;
  kind?: MessageKind;
  status?: MessageStatus;
  text?: string;
  round?: number | null;
  debateId?: string | null;
  replyTo?: string | null;
}): Message {
  const id = newId();
  // Une date par message : la pagination coupe sur la date, deux messages de la même milliseconde en perdraient un.
  const { last } = get<{ last: number }>('SELECT coalesce(max(created_at), 0) AS last FROM messages WHERE problem_id = ?', m.problemId)!;
  const now = Math.max(Date.now(), last + 1);
  run(
    `INSERT INTO messages (id, problem_id, thread_id, author_kind, author_id, kind, status, text, round, debate_id, reply_to, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    m.problemId,
    m.threadId ?? null,
    m.authorKind,
    m.authorId,
    m.kind ?? 'text',
    m.status ?? 'done',
    m.text ?? '',
    m.round ?? null,
    m.debateId ?? null,
    m.replyTo ?? null,
    now,
  );
  run('UPDATE problems SET updated_at = ? WHERE id = ?', now, m.problemId);
  emitMessage(id);
  emit({ type: 'problems' });
  return getMessage(id)!;
}

/** Change l'état ou le texte d'un message et le diffuse en entier. */
export function patchMessage(id: string, patch: { text?: string; status?: MessageStatus; error?: string | null }) {
  const cur = get<MessageRow>('SELECT * FROM messages WHERE id = ?', id);
  if (!cur) return;
  run('UPDATE messages SET text = ?, status = ?, error = ? WHERE id = ?', patch.text ?? cur.text, patch.status ?? cur.status, patch.error === undefined ? cur.error : patch.error, id);
  if (patch.status) run('UPDATE messages SET done_at = ? WHERE id = ?', patch.status === 'done' || patch.status === 'error' ? Date.now() : null, id);
  emitMessage(id);
  if (patch.status && patch.status !== cur.status) emit({ type: 'problems' });
}

/* ---------- Notifications ---------- */

export function notify(n: {
  userId: string;
  kind: NotificationKind;
  problemId: string;
  messageId?: string | null;
  threadId?: string | null;
  actorKind: ActorKind;
  actorId: string;
  preview: string;
}) {
  if (n.actorKind === 'user' && n.actorId === n.userId) return;
  run(
    `INSERT INTO notifications (id, user_id, kind, problem_id, message_id, thread_id, actor_kind, actor_id, preview, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    newId(),
    n.userId,
    n.kind,
    n.problemId,
    n.messageId ?? null,
    n.threadId ?? null,
    n.actorKind,
    n.actorId,
    // Coupé avant l'analyse : une réponse d'agent peut être très longue, et l'aperçu n'en montre que le début.
    plainText(n.preview.slice(0, 2000), nameOf).slice(0, 240),
    Date.now(),
  );
  emit({ type: 'notification', userId: n.userId });
}

/** Prévient les personnes mentionnées, puis celles qui suivent le fil. */
export function notifyForMessage(m: Message) {
  const active = new Set(all<{ id: string }>(`SELECT id FROM users WHERE status = 'active'`).map((u) => u.id));
  const base = { problemId: m.problemId, messageId: m.id, threadId: m.threadId, actorKind: m.authorKind, actorId: m.authorId, preview: m.text };
  const mentioned = mentionIds(m.text).filter((id) => active.has(id));
  for (const userId of mentioned) notify({ ...base, userId, kind: 'mention' });
  if (!m.threadId) return;
  const followers = all<{ id: string }>(
    `SELECT DISTINCT author_id AS id FROM messages WHERE (id = ? OR thread_id = ?) AND author_kind = 'user' AND deleted_at IS NULL`,
    m.threadId,
    m.threadId,
  );
  for (const { id } of followers) if (active.has(id) && !mentioned.includes(id)) notify({ ...base, userId: id, kind: 'reply' });
}
