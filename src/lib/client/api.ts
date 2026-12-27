'use client';

import { type QueryClient, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Agent,
  AgentId,
  ApiToken,
  Message,
  ModelOption,
  Notification,
  ProblemDetail,
  ProblemSummary,
  SearchResults,
  Settings,
  Solution,
  StreamEvent,
  User,
  VoteValue,
} from '../types';
import { toast } from '@/components/ui/toast';
import { type Change, inConversation, inThread, joinPages, passing, reading, type Thread } from './messages';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const body = init?.body === undefined ? undefined : JSON.stringify(init.body);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? (body === undefined ? 'GET' : 'POST'),
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body,
      // Une écriture courte survit à la fermeture de l'onglet. Le navigateur refuse au-delà de 64 Ko en vol, tous envois confondus.
      keepalive: !!body && body.length < 8000,
    });
  } catch {
    throw new ApiError('Le serveur ne répond pas. Vérifiez votre connexion.', 0);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && !location.pathname.startsWith('/connexion') && !location.pathname.startsWith('/invitation')) {
    location.href = `/connexion?retour=${encodeURIComponent(location.pathname + location.search)}`;
  }
  if (!res.ok) throw new ApiError(data?.error ?? 'Une erreur est survenue. Réessayez.', res.status);
  return data as T;
}

export const keys = {
  me: ['me'] as const,
  users: ['users'] as const,
  agents: ['agents'] as const,
  models: ['models'] as const,
  settings: ['settings'] as const,
  tokens: ['tokens'] as const,
  problems: ['problems'] as const,
  problem: (id: string) => ['problem', id] as const,
  messages: (problemId: string) => ['messages', problemId] as const,
  thread: (rootId: string) => ['thread', rootId] as const,
  notifications: ['notifications'] as const,
};

/* ---------- Lectures ---------- */

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api<User>('/me'), staleTime: Infinity });
export const useUsers = () => useQuery({ queryKey: keys.users, queryFn: () => api<User[]>('/users') });
export const useAgents = () => useQuery({ queryKey: keys.agents, queryFn: () => api<Agent[]>('/agents') });
/** Modèles proposés par chaque CLI. Le serveur les relit une fois par heure. */
export const useModels = () => useQuery({ queryKey: keys.models, queryFn: () => api<Record<AgentId, ModelOption[]>>('/agents/models'), staleTime: 3_600_000 });
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: () => api<Settings>('/settings') });
export const useTokens = () => useQuery({ queryKey: keys.tokens, queryFn: () => api<ApiToken[]>('/tokens') });
export const useProblems = () => useQuery({ queryKey: keys.problems, queryFn: () => api<ProblemSummary[]>('/problems') });
export const useProblem = (id: string) => useQuery({ queryKey: keys.problem(id), queryFn: () => api<ProblemDetail>(`/problems/${id}`) });
/** Les 60 derniers messages de la conversation principale. Charger plus ancien : `loadOlder`. */
export const useMessages = (problemId: string) =>
  useQuery({
    queryKey: keys.messages(problemId),
    queryFn: ({ client }) =>
      reading(
        async () => {
          const recent = await api<Message[]>(`/problems/${problemId}/messages`);
          return joinPages(client.getQueryData<Message[]>(keys.messages(problemId)) ?? [], recent);
        },
        (list, c) => inConversation(list, problemId, c),
      ),
  });
export const useThread = (rootId: string) =>
  useQuery({ queryKey: keys.thread(rootId), queryFn: () => reading(() => api<Thread>(`/messages/${rootId}/thread`), inThread) });
export const useNotifications = () => useQuery({ queryKey: keys.notifications, queryFn: () => api<Notification[]>('/notifications') });
export const useSearch = (q: string) =>
  useQuery({
    queryKey: ['search', q],
    queryFn: () => api<SearchResults>(`/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length > 1,
    placeholderData: (prev) => prev,
  });

/** Nom, couleur et logo de n'importe quel auteur : utilisateur, agent, ou carte de débat (`agents`). */
export function useDirectory() {
  const { data: users = [], isSuccess: usersReady } = useUsers();
  const { data: agents = [], isSuccess: agentsReady } = useAgents();
  // Tant que l'annuaire charge, on ne sait pas encore si un compte a disparu.
  const unknown = usersReady && agentsReady ? 'Compte supprimé' : '…';
  return {
    users,
    agents,
    user: (id: string | null) => users.find((u) => u.id === id),
    name: (id: string) => (id === 'agents' ? 'Agents' : (agents.find((a) => a.id === id)?.name ?? users.find((u) => u.id === id)?.name ?? unknown)),
  };
}

/* ---------- Écritures ---------- */

const fail = (e: unknown) => toast.error(e instanceof Error ? e.message : 'Une erreur est survenue. Réessayez.');

function useWrite<V, R>(fn: (vars: V) => Promise<R>, after?: (qc: QueryClient, vars: V, result: R) => void, mutationKey?: string[]) {
  const qc = useQueryClient();
  return useMutation({ mutationKey, mutationFn: fn, onSuccess: (r, v) => after?.(qc, v, r), onError: fail });
}

export const useCreateProblem = () =>
  useWrite(
    (v: Partial<Pick<ProblemSummary, 'title' | 'icon' | 'status' | 'priority' | 'tags' | 'ownerId'>>) => api<ProblemDetail>('/problems', { body: v }),
    (qc, _, p) => {
      qc.setQueryData(keys.problem(p.id), p);
      void qc.invalidateQueries({ queryKey: keys.problems });
    },
  );

export type ProblemPatch = Partial<Pick<ProblemDetail, 'title' | 'icon' | 'status' | 'priority' | 'tags' | 'ownerId' | 'decision'>>;

/** `seen` : les textes à l'écran au moment d'enregistrer. Le serveur répond 409 si un collègue les a changés depuis. */
type Seen<T> = { seen?: Partial<T> };

/** Mise à jour optimiste des propriétés d'un problème, dans la page et dans les listes. */
export function usePatchProblem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: ProblemPatch & Seen<ProblemDetail> & { id: string }) => api<ProblemDetail>(`/problems/${id}`, { method: 'PATCH', body: patch }),
    onMutate: ({ id, seen: _, ...patch }) => {
      // Une relecture partie avant cette modification ramènerait l'ancienne valeur ; l'évènement du serveur en relance une.
      void qc.cancelQueries({ queryKey: keys.problem(id) });
      void qc.cancelQueries({ queryKey: keys.problems });
      const before = { one: qc.getQueryData(keys.problem(id)), list: qc.getQueryData(keys.problems) };
      qc.setQueryData<ProblemDetail>(keys.problem(id), (p) => p && { ...p, ...patch });
      qc.setQueryData<ProblemSummary[]>(keys.problems, (l) => l?.map((p) => (p.id === id ? { ...p, ...patch } : p)));
      return before;
    },
    onError: (e, { id }, before) => {
      qc.setQueryData(keys.problem(id), before?.one);
      qc.setQueryData(keys.problems, before?.list);
      void qc.invalidateQueries({ queryKey: keys.problem(id) });
      void qc.invalidateQueries({ queryKey: keys.problems });
      fail(e);
    },
  });
}

/** Enregistre le corps de la page. 409 si quelqu'un d'autre a enregistré entre-temps : l'appelant décide quoi faire. */
export const saveBody = (id: string, v: { body: unknown; bodyText: string; bodyVersion: number }) =>
  api<{ bodyVersion: number }>(`/problems/${id}/body`, { method: 'PUT', body: v });

const ARCHIVE = ['archiver'];
export const useDeleteProblem = () =>
  useWrite((id: string) => api(`/problems/${id}`, { method: 'DELETE' }), (qc) => void qc.invalidateQueries({ queryKey: keys.problems }), ARCHIVE);
/** Je viens d'archiver ce problème, d'où que ce soit : sa page se ferme, elle ne doit pas annoncer qu'il n'existe pas. */
export const useArchiving = (id: string) =>
  useMutationState({ filters: { mutationKey: ARCHIVE }, select: (m) => m.state.variables === id && m.state.status !== 'error' }).some(Boolean);

export const useRestoreProblem = () =>
  useWrite((id: string) => api(`/problems/${id}/restore`, { body: {} }), (qc, id) => {
    // La page rouverte ne doit plus se croire archivée.
    const past = qc.getMutationCache();
    past.findAll({ mutationKey: ARCHIVE }).forEach((m) => m.state.variables === id && past.remove(m));
    void qc.invalidateQueries({ queryKey: keys.problem(id) });
    void qc.invalidateQueries({ queryKey: keys.problems });
  });

export function useFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => api(`/problems/${id}/favorite`, { method: 'PUT', body: { on } }),
    onMutate: ({ id, on }) => {
      qc.setQueryData<ProblemDetail>(keys.problem(id), (p) => p && { ...p, favorite: on });
      qc.setQueryData<ProblemSummary[]>(keys.problems, (l) => l?.map((p) => (p.id === id ? { ...p, favorite: on } : p)));
    },
    onError: fail,
  });
}

export function markRead(qc: QueryClient, problemId: string) {
  qc.setQueryData<ProblemSummary[]>(keys.problems, (l) => l?.map((p) => (p.id === problemId ? { ...p, unread: false } : p)));
  void api(`/problems/${problemId}/read`, { method: 'PUT', body: {} }).catch(() => {});
}

export type SolutionInput = Partial<Pick<Solution, 'title' | 'summary' | 'pros' | 'cons' | 'compromise' | 'status' | 'position'>>;
const refreshProblem = (qc: QueryClient, v: { problemId: string }) => void qc.invalidateQueries({ queryKey: keys.problem(v.problemId) });
export const useCreateSolution = () =>
  useWrite(({ problemId, ...v }: SolutionInput & { problemId: string }) => api<Solution>(`/problems/${problemId}/solutions`, { body: v }), refreshProblem);
export const usePatchSolution = () =>
  useWrite(
    ({ id, problemId: _p, ...v }: SolutionInput & Seen<Solution> & { id: string; problemId: string }) => api<Solution>(`/solutions/${id}`, { method: 'PATCH', body: v }),
    refreshProblem,
  );
export const useDeleteSolution = () =>
  useWrite(({ id }: { id: string; problemId: string }) => api(`/solutions/${id}`, { method: 'DELETE' }), refreshProblem);
/** `value: null` retire le vote. */
export const useVote = () =>
  useWrite(
    ({ id, problemId: _p, ...v }: { id: string; problemId: string; value: VoteValue | null; comment?: string }) =>
      api(`/solutions/${id}/vote`, { method: 'PUT', body: v }),
    refreshProblem,
  );
/** Ajoute à la page une solution proposée par un débat, avec les votes des agents. */
export const useAdoptSolution = () =>
  useWrite(({ debateId, index }: { debateId: string; problemId: string; index: number }) => api<Solution>(`/debates/${debateId}/adopt`, { body: { index } }), refreshProblem);

/** Envoi optimiste : le message apparaît tout de suite, puis prend l'identité donnée par le serveur. */
export function useSendMessage(problemId: string, threadId: string | null = null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ text }: { text: string }) => api<Message>(`/problems/${problemId}/messages`, { body: { text, threadId } }),
    onMutate: ({ text }) => {
      // Pas de crypto.randomUUID : il n'existe pas en http sur le réseau local.
      const id = `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const me = qc.getQueryData<User>(keys.me);
      upsertMessage(qc, {
        id, problemId, threadId, text, authorKind: 'user', authorId: me?.id ?? '', kind: 'text', status: 'done', error: null, round: null,
        debate: null, replyTo: null, reactions: [], thread: null, createdAt: Date.now(), editedAt: null, deleted: false,
      });
      return { id };
    },
    onSuccess: (message, _, ctx) => {
      removeMessage(qc, ctx.id, problemId, threadId);
      upsertMessage(qc, message);
    },
    onError: (e, _, ctx) => {
      if (ctx) removeMessage(qc, ctx.id, problemId, threadId);
      fail(e);
    },
  });
}
export const useEditMessage = () =>
  useWrite(({ id, text }: { id: string; text: string }) => api<Message>(`/messages/${id}`, { method: 'PATCH', body: { text } }), (qc, _, m) => upsertMessage(qc, m));
export const useDeleteMessage = () => useWrite((id: string) => api(`/messages/${id}`, { method: 'DELETE' }));
export const useReact = () =>
  useWrite(({ id, emoji }: { id: string; emoji: string }) => api<Message>(`/messages/${id}/reaction`, { method: 'PUT', body: { emoji } }), (qc, _, m) => upsertMessage(qc, m));
/** Arrête la réponse d'un agent, ou tout le débat si le message est une carte de débat. */
export const useStopMessage = () => useWrite((id: string) => api(`/messages/${id}/stop`, { body: {} }));
export const useRetryMessage = () => useWrite((id: string) => api(`/messages/${id}/retry`, { body: {} }));

export const useMarkNotifications = () =>
  useWrite((v: { ids?: string[] }) => api('/notifications', { method: 'PATCH', body: v }), (qc) => void qc.invalidateQueries({ queryKey: keys.notifications }));

/** Ferme la session, ou dit pourquoi et rend false. Chargement complet : rien du cache de ce compte ne reste en mémoire. */
export const signOut = () => api('/auth/logout', { body: {} }).then(() => ((location.href = '/connexion'), true), (e) => (fail(e), false));

export const useInvite = () =>
  useWrite((v: { email: string; name: string; role: User['role'] }) => api<{ user: User; link: string }>('/users', { body: v }), (qc) => void qc.invalidateQueries({ queryKey: keys.users }));
export const usePatchUser = () =>
  useWrite(({ id, ...v }: { id: string } & Partial<Pick<User, 'name' | 'role' | 'status'>>) => api<User>(`/users/${id}`, { method: 'PATCH', body: v }), (qc, _, u) => {
    qc.setQueryData<User[]>(keys.users, (l) => l?.map((x) => (x.id === u.id ? u : x)));
    void qc.invalidateQueries({ queryKey: keys.users });
  });
export const useDeleteUser = () => useWrite((id: string) => api(`/users/${id}`, { method: 'DELETE' }), (qc) => void qc.invalidateQueries({ queryKey: keys.users }));
export const useUserLink = () => useWrite((id: string) => api<{ link: string }>(`/users/${id}/link`, { body: {} }));
export const usePatchMe = () =>
  useWrite((v: { name?: string; color?: string }) => api<User>('/me', { method: 'PATCH', body: v }), (qc, _, me) => {
    qc.setQueryData(keys.me, me);
    void qc.invalidateQueries({ queryKey: keys.users });
  });

/** `secret` n'est rendu qu'ici : à copier tout de suite. */
export const useCreateToken = () =>
  useWrite((v: { name: string }) => api<{ token: ApiToken; secret: string }>('/tokens', { body: v }), (qc) => void qc.invalidateQueries({ queryKey: keys.tokens }));
export const useDeleteToken = () =>
  useWrite((id: string) => api(`/tokens/${id}`, { method: 'DELETE' }), (qc) => void qc.invalidateQueries({ queryKey: keys.tokens }));

export const usePatchAgent = () =>
  useWrite(
    ({ id, ...v }: { id: AgentId } & Partial<Pick<Agent, 'enabled' | 'model' | 'effort' | 'timeoutS' | 'instructions'>>) =>
      api<Agent>(`/agents/${id}`, { method: 'PATCH', body: v }),
    (qc) => void qc.invalidateQueries({ queryKey: keys.agents }),
  );
export const useCheckAgent = () =>
  useWrite((id: AgentId) => api<{ ok: boolean; ms: number; text: string }>(`/agents/${id}/check`, { body: {} }), (qc) => void qc.invalidateQueries({ queryKey: keys.agents }));
export const usePatchSettings = () =>
  useWrite((v: Partial<Settings>) => api<Settings>('/settings', { method: 'PATCH', body: v }), (qc, _, s) => qc.setQueryData(keys.settings, s));

/* ---------- Cache et temps réel ---------- */

/** Écrit un changement dans la conversation et dans le fil concernés, et le signale aux lectures en route. */
function change(qc: QueryClient, c: Change) {
  passing(c);
  const { problemId, threadId } = c.type === 'message' ? c.message : c;
  if (!threadId) qc.setQueryData<Message[]>(keys.messages(problemId), (l) => l && inConversation(l, problemId, c));
  qc.setQueryData<Thread>(keys.thread(threadId ?? (c.type === 'message' ? c.message.id : c.id)), (t) => t && inThread(t, c));
}
const upsertMessage = (qc: QueryClient, message: Message) => change(qc, { type: 'message', message });
const removeMessage = (qc: QueryClient, id: string, problemId: string, threadId: string | null) => change(qc, { type: 'message.removed', id, problemId, threadId });

/** Ajoute les messages antérieurs au plus ancien chargé. Renvoie false quand il n'y en a plus. */
export async function loadOlder(qc: QueryClient, problemId: string): Promise<boolean> {
  const first = qc.getQueryData<Message[]>(keys.messages(problemId))?.[0];
  if (!first) return false;
  const older = await api<Message[]>(`/problems/${problemId}/messages?before=${first.createdAt}`);
  // Si une relecture a changé le début de la liste entre-temps, cette page ne s'y raccorde plus : le prochain défilement en demandera une autre.
  qc.setQueryData<Message[]>(keys.messages(problemId), (l) => (l?.[0]?.id === first.id ? [...older, ...l] : l));
  return older.length > 0;
}

let due = 0;
let timer: number | undefined;
/** Un débat émet des dizaines d'évènements : la liste est relue tout de suite, puis au plus une fois par 400 ms. */
function refreshProblems(qc: QueryClient) {
  timer ??= window.setTimeout(() => {
    timer = undefined;
    due = Date.now() + 400;
    void qc.invalidateQueries({ queryKey: keys.problems });
  }, Math.max(0, due - Date.now()));
}

export function applyEvent(qc: QueryClient, e: StreamEvent, myId: string | undefined) {
  switch (e.type) {
    case 'message':
    case 'message.removed':
      return change(qc, e);
    case 'delta': {
      const add = (m: Message) => (m.id === e.id ? { ...m, status: 'streaming' as const, text: m.text + e.text } : m);
      if (e.threadId) return qc.setQueryData<Thread>(keys.thread(e.threadId), (t) => t && { ...t, replies: t.replies.map(add) });
      return qc.setQueryData<Message[]>(keys.messages(e.problemId), (l) => l?.map(add));
    }
    case 'problems':
      return refreshProblems(qc);
    case 'problem':
      return void qc.invalidateQueries({ queryKey: keys.problem(e.id) });
    case 'notification':
      return e.userId === myId ? void qc.invalidateQueries({ queryKey: keys.notifications }) : undefined;
    case 'users':
      void qc.invalidateQueries({ queryKey: keys.me });
      return void qc.invalidateQueries({ queryKey: keys.users });
    case 'agents':
      void qc.invalidateQueries({ queryKey: keys.settings });
      return void qc.invalidateQueries({ queryKey: keys.agents });
  }
}
