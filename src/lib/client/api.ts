'use client';

import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Agent,
  AgentId,
  Message,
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

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? (init?.body === undefined ? 'GET' : 'POST'),
      headers: init?.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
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
  settings: ['settings'] as const,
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
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: () => api<Settings>('/settings') });
export const useProblems = () => useQuery({ queryKey: keys.problems, queryFn: () => api<ProblemSummary[]>('/problems') });
export const useProblem = (id: string) => useQuery({ queryKey: keys.problem(id), queryFn: () => api<ProblemDetail>(`/problems/${id}`) });
/** Les 60 derniers messages de la conversation principale. Charger plus ancien : `loadOlder`. */
export const useMessages = (problemId: string) =>
  useQuery({
    queryKey: keys.messages(problemId),
    queryFn: async ({ client }) => {
      const recent = await api<Message[]>(`/problems/${problemId}/messages`);
      // Une relecture ne rend que les 60 derniers : on garde les plus anciens déjà chargés, sinon la page remonte d'un coup.
      const loaded = recent.length < 60 ? [] : (client.getQueryData<Message[]>(keys.messages(problemId)) ?? []);
      return [...loaded.filter((m) => m.createdAt < recent[0].createdAt), ...recent];
    },
  });
export interface Thread {
  root: Message;
  replies: Message[];
}
export const useThread = (rootId: string | null) =>
  useQuery({ queryKey: keys.thread(rootId ?? ''), queryFn: () => api<Thread>(`/messages/${rootId}/thread`), enabled: !!rootId });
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

function useWrite<V, R>(fn: (vars: V) => Promise<R>, after?: (qc: QueryClient, vars: V, result: R) => void) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (r, v) => after?.(qc, v, r), onError: fail });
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

/** Mise à jour optimiste des propriétés d'un problème, dans la page et dans les listes. */
export function usePatchProblem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: ProblemPatch & { id: string }) => api<ProblemDetail>(`/problems/${id}`, { method: 'PATCH', body: patch }),
    onMutate: ({ id, ...patch }) => {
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

export const useDeleteProblem = () =>
  useWrite((id: string) => api(`/problems/${id}`, { method: 'DELETE' }), (qc) => void qc.invalidateQueries({ queryKey: keys.problems }));

export const useRestoreProblem = () =>
  useWrite((id: string) => api(`/problems/${id}/restore`, { body: {} }), (qc, id) => {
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
    ({ id, problemId: _p, ...v }: SolutionInput & { id: string; problemId: string }) => api<Solution>(`/solutions/${id}`, { method: 'PATCH', body: v }),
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
  useWrite((v: { name?: string; color?: string; password?: { current: string; next: string } }) => api<User>('/me', { method: 'PATCH', body: v }), (qc, _, me) => {
    qc.setQueryData(keys.me, me);
    void qc.invalidateQueries({ queryKey: keys.users });
  });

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

const put = (list: Message[], m: Message) => {
  const i = list.findIndex((x) => x.id === m.id);
  if (i >= 0) return list.with(i, m);
  // Mon message peut revenir par le flux avant la réponse à son envoi : il prend la place du provisoire au lieu de s'afficher deux fois.
  const mine = m.id.startsWith('tmp-') ? -1 : list.findIndex((x) => x.id.startsWith('tmp-') && x.authorId === m.authorId && x.text.trim() === m.text);
  return [...(mine < 0 ? list : list.toSpliced(mine, 1)), m].sort((a, b) => a.createdAt - b.createdAt);
};

export function upsertMessage(qc: QueryClient, m: Message) {
  if (m.threadId) {
    qc.setQueryData<Thread>(keys.thread(m.threadId), (t) => t && { ...t, replies: put(t.replies, m) });
    return;
  }
  qc.setQueryData<Message[]>(keys.messages(m.problemId), (l) => l && put(l, m));
  qc.setQueryData<Thread>(keys.thread(m.id), (t) => t && { ...t, root: m });
}

export function removeMessage(qc: QueryClient, id: string, problemId: string, threadId: string | null) {
  if (threadId) qc.setQueryData<Thread>(keys.thread(threadId), (t) => t && { ...t, replies: t.replies.filter((m) => m.id !== id) });
  else qc.setQueryData<Message[]>(keys.messages(problemId), (l) => l?.filter((m) => m.id !== id));
}

/** Ajoute les messages antérieurs au plus ancien chargé. Renvoie false quand il n'y en a plus. */
export async function loadOlder(qc: QueryClient, problemId: string): Promise<boolean> {
  const list = qc.getQueryData<Message[]>(keys.messages(problemId)) ?? [];
  if (!list.length) return false;
  const older = await api<Message[]>(`/problems/${problemId}/messages?before=${list[0].createdAt}`);
  qc.setQueryData<Message[]>(keys.messages(problemId), (l = []) => [...older.filter((o) => !l.some((m) => m.id === o.id)), ...l]);
  return older.length > 0;
}

export function applyEvent(qc: QueryClient, e: StreamEvent, myId: string | undefined) {
  switch (e.type) {
    case 'message':
      return upsertMessage(qc, e.message);
    case 'delta': {
      const add = (m: Message) => (m.id === e.id ? { ...m, status: 'streaming' as const, text: m.text + e.text } : m);
      if (e.threadId) return qc.setQueryData<Thread>(keys.thread(e.threadId), (t) => t && { ...t, replies: t.replies.map(add) });
      return qc.setQueryData<Message[]>(keys.messages(e.problemId), (l) => l?.map(add));
    }
    case 'message.removed':
      return removeMessage(qc, e.id, e.problemId, e.threadId);
    case 'problems':
      return void qc.invalidateQueries({ queryKey: keys.problems });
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
