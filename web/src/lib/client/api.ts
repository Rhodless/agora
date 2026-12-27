'use client';

import { type QueryClient, useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { common, noteText } from '@/lib/i18n';
import type {
  Agent, AgentPatch, ApiToken, BodySaved, BodyUpdate, Event, Instance, MailSettings, MailUpdate, Message, NewAgent, Note, Notification,
  ProblemDetail, ProblemPatch, ProblemSummary, Provider, Role, SearchResults, Settings, SettingsPatch, SignIn, SignInUpdate,
  Solution, SolutionPatch, User, VoteValue,
} from '../types';
import { toast } from '@/components/ui/toast';
import { type Change, inConversation, inThread, joinPages, passing, reading, type Thread } from './messages';

/** A refused request. `message` is ready to show, in the reader's language. */
export class ApiError extends Error {
  constructor(
    public note: Note,
    public status: number,
  ) {
    super(noteText(note));
  }
}

/** The server answered no: asking again changes nothing. */
export const isRefusal = (e: unknown) => e instanceof ApiError && e.status >= 400 && e.status < 500;

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const body = init?.body === undefined ? undefined : JSON.stringify(init.body);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? (body === undefined ? 'GET' : 'POST'),
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body,
      // A short write outlives the tab. Browsers refuse more than 64 KB in flight, all requests together.
      keepalive: !!body && body.length < 8000,
    });
  } catch {
    throw new ApiError({ code: 'unreachable', params: {} }, 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? { code: 'internal', params: {} }, res.status);
  return data as T;
}

export const keys = {
  instance: ['instance'] as const,
  me: ['me'] as const,
  users: ['users'] as const,
  agents: ['agents'] as const,
  providers: ['providers'] as const,
  signIn: ['sign-in'] as const,
  mail: ['mail'] as const,
  settings: ['settings'] as const,
  tokens: ['tokens'] as const,
  problems: ['problems'] as const,
  problem: (id: string) => ['problem', id] as const,
  messages: (problemId: string) => ['messages', problemId] as const,
  thread: (rootId: string) => ['thread', rootId] as const,
  notifications: ['notifications'] as const,
};

/* ---------- Reads ---------- */

// Nothing can be drawn without these two: they are asked for until the server answers.
const vital = { staleTime: Infinity, retry: (_: number, e: Error) => !isRefusal(e), retryDelay: (n: number) => Math.min(1000 * (n + 1), 5000) };
export const useInstance = () => useQuery({ queryKey: keys.instance, queryFn: () => api<Instance>('/instance'), ...vital });
export const useMe = ({ enabled = true } = {}) => useQuery({ queryKey: keys.me, queryFn: () => api<User>('/me'), ...vital, enabled });
export const useUsers = () => useQuery({ queryKey: keys.users, queryFn: () => api<User[]>('/users') });
export const useAgents = () => useQuery({ queryKey: keys.agents, queryFn: () => api<Agent[]>('/agents') });
/** Command line tools found on the host and API keys, with their state and models. */
export const useProviders = () => useQuery({ queryKey: keys.providers, queryFn: () => api<Provider[]>('/providers') });
export const useSignInSettings = () => useQuery({ queryKey: keys.signIn, queryFn: () => api<SignIn>('/settings/sign-in') });
/** `null` when no mail server is set. */
export const useMail = () => useQuery({ queryKey: keys.mail, queryFn: () => api<MailSettings | null>('/settings/mail') });
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: () => api<Settings>('/settings') });
export const useTokens = () => useQuery({ queryKey: keys.tokens, queryFn: () => api<ApiToken[]>('/tokens') });
export const useProblems = () => useQuery({ queryKey: keys.problems, queryFn: () => api<ProblemSummary[]>('/problems') });
export const useProblem = (id: string) => useQuery({ queryKey: keys.problem(id), queryFn: () => api<ProblemDetail>(`/problems/${id}`) });
/** Latest page of the main conversation. Older ones: `loadOlder`. */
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

/** Name and look of any author: user, agent, or debate card (`agents`). Deleted agents keep their name. */
export function useDirectory() {
  const { data: users = [], isSuccess: usersReady } = useUsers();
  const { data: all = [], isSuccess: agentsReady } = useAgents();
  // While the directory loads, nobody can say whether an account is gone.
  const unknown = usersReady && agentsReady ? common('deletedAccount') : '…';
  return {
    users,
    /** Agents of the workspace, without the deleted ones. */
    agents: all.filter((a) => !a.deleted),
    user: (id: string | null) => users.find((u) => u.id === id),
    agent: (id: string) => all.find((a) => a.id === id),
    name: (id: string) => (id === 'agents' ? common('agents') : (all.find((a) => a.id === id)?.name ?? users.find((u) => u.id === id)?.name ?? unknown)),
  };
}

/* ---------- Writes ---------- */

const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : noteText({ code: 'internal', params: {} }));

function useWrite<V, R>(fn: (vars: V) => Promise<R>, after?: (qc: QueryClient, vars: V, result: R) => void, mutationKey?: string[]) {
  const qc = useQueryClient();
  return useMutation({ mutationKey, mutationFn: fn, onSuccess: (r, v) => after?.(qc, v, r), onError: fail });
}

export const useCreateProblem = () =>
  useWrite(
    (v: ProblemPatch) => api<ProblemDetail>('/problems', { body: v }),
    (qc, _, p) => {
      qc.setQueryData(keys.problem(p.id), p);
      void qc.invalidateQueries({ queryKey: keys.problems });
    },
  );

/** Optimistic change of a problem's properties, on its page and in the lists. */
export function usePatchProblem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: ProblemPatch & { id: string }) => api<ProblemDetail>(`/problems/${id}`, { method: 'PATCH', body: patch }),
    onMutate: ({ id, seen: _, ...patch }) => {
      // A read that started before this change would bring the old value back; the server's event starts a new one.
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

/** Saves the page. 409 when someone else saved in the meantime: the caller decides what to do. */
export const saveBody = (id: string, v: BodyUpdate) => api<BodySaved>(`/problems/${id}/body`, { method: 'PUT', body: v });

const ARCHIVE = ['archive'];
export const useDeleteProblem = () =>
  useWrite((id: string) => api(`/problems/${id}`, { method: 'DELETE' }), (qc) => void qc.invalidateQueries({ queryKey: keys.problems }), ARCHIVE);
/** I just archived this problem, from wherever: its page is closing and must not claim that it does not exist. */
export const useArchiving = (id: string) =>
  useMutationState({ filters: { mutationKey: ARCHIVE }, select: (m) => m.state.variables === id && m.state.status !== 'error' }).some(Boolean);

export const useRestoreProblem = () =>
  useWrite((id: string) => api(`/problems/${id}/restore`, { body: {} }), (qc, id) => {
    // The reopened page must no longer believe it is archived.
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

const refreshProblem = (qc: QueryClient, v: { problemId: string }) => void qc.invalidateQueries({ queryKey: keys.problem(v.problemId) });
export const useCreateSolution = () =>
  useWrite(({ problemId, ...v }: SolutionPatch & { problemId: string }) => api<Solution>(`/problems/${problemId}/solutions`, { body: v }), refreshProblem);
export const usePatchSolution = () =>
  useWrite(
    ({ id, problemId: _p, ...v }: SolutionPatch & { id: string; problemId: string }) => api<Solution>(`/solutions/${id}`, { method: 'PATCH', body: v }),
    refreshProblem,
  );
export const useDeleteSolution = () =>
  useWrite(({ id }: { id: string; problemId: string }) => api(`/solutions/${id}`, { method: 'DELETE' }), refreshProblem);
/** `value: null` takes the vote back. */
export const useVote = () =>
  useWrite(
    ({ id, problemId: _p, ...v }: { id: string; problemId: string; value: VoteValue | null; comment?: string }) =>
      api(`/solutions/${id}/vote`, { method: 'PUT', body: v }),
    refreshProblem,
  );
/** Adds a debate's proposal to the page, with the agents' votes. */
export const useAdoptProposal = () =>
  useWrite(({ debateId, index }: { debateId: string; problemId: string; index: number }) => api<Solution>(`/debates/${debateId}/adopt`, { body: { index } }), refreshProblem);

/** Optimistic: the message shows at once, then takes the identity given by the server. */
export function useSendMessage(problemId: string, threadId: string | null = null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ text }: { text: string }) => api<Message>(`/problems/${problemId}/messages`, { body: { text, threadId } }),
    onMutate: ({ text }) => {
      // No crypto.randomUUID: it does not exist over plain http on a local network.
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
/** Stops an answer, or the whole debate when the message is its card. */
export const useStopMessage = () => useWrite((id: string) => api(`/messages/${id}/stop`, { body: {} }));
export const useRetryMessage = () => useWrite((id: string) => api(`/messages/${id}/retry`, { body: {} }));

export const useMarkNotifications = () =>
  useWrite((v: { ids?: string[] }) => api('/notifications', { method: 'PATCH', body: v }), (qc) => void qc.invalidateQueries({ queryKey: keys.notifications }));

/* Accounts */

const refresh = (...list: (readonly string[])[]) => (qc: QueryClient) => void list.forEach((queryKey) => void qc.invalidateQueries({ queryKey }));

/** Ends the session, or says why not and returns false. Full reload: nothing of this account stays in memory. */
export const signOut = () => api('/auth/logout', { body: {} }).then(() => ((location.href = '/sign-in'), true), (e) => (fail(e), false));

/** `emailed`: the invitation went out by email; otherwise `link` is for the admin to pass on. */
export const useInvite = () => useWrite((v: { email: string; name: string; role: Role }) => api<{ user: User; link: string; emailed: boolean }>('/users', { body: v }), refresh(keys.users));
export const usePatchUser = () =>
  useWrite(({ id, ...v }: { id: string; name?: string; role?: Role; status?: User['status'] }) => api<User>(`/users/${id}`, { method: 'PATCH', body: v }), (qc, _, u) => {
    qc.setQueryData<User[]>(keys.users, (l) => l?.map((x) => (x.id === u.id ? u : x)));
    refresh(keys.users)(qc);
  });
export const useDeleteUser = () => useWrite((id: string) => api(`/users/${id}`, { method: 'DELETE' }), refresh(keys.users));
export const useUserLink = () => useWrite((id: string) => api<{ link: string; emailed: boolean }>(`/users/${id}/link`, { body: {} }));
/** Optimistic: a new language or name shows at once, and goes back if the server refuses it. */
export function usePatchMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: Partial<Pick<User, 'name' | 'color' | 'locale'>>) => api<User>('/me', { method: 'PATCH', body: v }),
    onMutate: (v) => {
      void qc.cancelQueries({ queryKey: keys.me });
      const before = qc.getQueryData<User>(keys.me);
      qc.setQueryData<User>(keys.me, (me) => me && { ...me, ...v });
      return before;
    },
    onSuccess: (me) => {
      qc.setQueryData(keys.me, me);
      refresh(keys.users)(qc);
    },
    onError: (e, _, before) => {
      qc.setQueryData(keys.me, before);
      fail(e);
    },
  });
}

/** `secret` is only returned here: copy it at once. */
export const useCreateToken = () => useWrite((v: { name: string }) => api<{ token: ApiToken; secret: string }>('/tokens', { body: v }), refresh(keys.tokens));
export const useDeleteToken = () => useWrite((id: string) => api(`/tokens/${id}`, { method: 'DELETE' }), refresh(keys.tokens));

/* Setup and workspace */

export const useFinishSetup = () => useWrite((_: void) => api('/setup/finish', { body: {} }), refresh(keys.instance));
export const usePatchSettings = () =>
  useWrite((v: SettingsPatch) => api<Settings>('/settings', { method: 'PATCH', body: v }), (qc, _, s) => {
    qc.setQueryData(keys.settings, s);
    refresh(keys.instance)(qc);
  });
export const useSaveSignIn = () => useWrite((v: SignInUpdate) => api<SignIn>('/settings/sign-in', { method: 'PUT', body: v }), refresh(keys.signIn, keys.instance, keys.me, keys.users));
export const useSaveMail = () => useWrite((v: MailUpdate) => api<MailSettings>('/settings/mail', { method: 'PUT', body: v }), refresh(keys.mail, keys.signIn, keys.instance));
export const useDeleteMail = () => useWrite((_: void) => api('/settings/mail', { method: 'DELETE' }), refresh(keys.mail, keys.signIn, keys.instance));
export const useTestMail = () => useWrite((v: { to: string }) => api('/settings/mail/test', { body: v }));

/* Models and agents */

const putProvider = (qc: QueryClient, _: unknown, p: Provider) => {
  qc.setQueryData<Provider[]>(keys.providers, (l) => l && (l.some((x) => x.id === p.id) ? l.map((x) => (x.id === p.id ? p : x)) : [...l, p]));
  refresh(keys.agents)(qc);
};
export const useDeleteProvider = () => useWrite((id: string) => api(`/providers/${id}`, { method: 'DELETE' }), refresh(keys.providers, keys.agents));
/** Asks one provider for its state and models. Spends no token. */
export const useRefreshProvider = () => useWrite((id: string) => api<Provider>(`/providers/${id}/refresh`, { body: {} }), putProvider);
export const useRefreshProviders = () => useWrite((_: void) => api<Provider[]>('/providers/refresh', { body: {} }), refresh(keys.providers, keys.agents));
export const useCreateAgent = () => useWrite((v: NewAgent) => api<Agent>('/agents', { body: v }), refresh(keys.agents, keys.settings));
export const usePatchAgent = () => useWrite(({ id, ...v }: AgentPatch & { id: string }) => api<Agent>(`/agents/${id}`, { method: 'PATCH', body: v }), refresh(keys.agents));
export const useDeleteAgent = () => useWrite((id: string) => api(`/agents/${id}`, { method: 'DELETE' }), refresh(keys.agents, keys.settings));

/* ---------- Cache and live events ---------- */

/** Writes a change in the conversation and the thread it touches, and tells the reads in flight. */
function change(qc: QueryClient, c: Change) {
  passing(c);
  const { problemId, threadId } = c.type === 'message' ? c.message : c;
  if (!threadId) qc.setQueryData<Message[]>(keys.messages(problemId), (l) => l && inConversation(l, problemId, c));
  qc.setQueryData<Thread>(keys.thread(threadId ?? (c.type === 'message' ? c.message.id : c.id)), (t) => t && inThread(t, c));
}
const upsertMessage = (qc: QueryClient, message: Message) => change(qc, { type: 'message', message });
const removeMessage = (qc: QueryClient, id: string, problemId: string, threadId: string | null) => change(qc, { type: 'message_removed', id, problemId, threadId });

/** Adds the messages before the oldest one loaded. Returns false when there are none left. */
export async function loadOlder(qc: QueryClient, problemId: string): Promise<boolean> {
  const first = qc.getQueryData<Message[]>(keys.messages(problemId))?.[0];
  if (!first) return false;
  const older = await api<Message[]>(`/problems/${problemId}/messages?before=${first.createdAt}`);
  // If a new read changed the top of the list meanwhile, this page no longer joins it: the next scroll asks again.
  qc.setQueryData<Message[]>(keys.messages(problemId), (l) => (l?.[0]?.id === first.id ? [...older, ...l] : l));
  return older.length > 0;
}

let due = 0;
let timer: number | undefined;
/** A debate sends dozens of events: the list is read at once, then every 400 ms at most. */
function refreshProblems(qc: QueryClient) {
  timer ??= window.setTimeout(() => {
    timer = undefined;
    due = Date.now() + 400;
    void qc.invalidateQueries({ queryKey: keys.problems });
  }, Math.max(0, due - Date.now()));
}

export function applyEvent(qc: QueryClient, e: Event, myId: string | undefined) {
  switch (e.type) {
    case 'message':
    case 'message_removed':
      return change(qc, e);
    case 'delta': {
      const add = (m: Message) => (m.id === e.id ? { ...m, status: 'streaming' as const, text: m.text + e.text } : m);
      if (e.threadId) return qc.setQueryData<Thread>(keys.thread(e.threadId), (t) => t && { ...t, replies: t.replies.map(add) });
      return qc.setQueryData<Message[]>(keys.messages(e.problemId), (l) => l?.map(add));
    }
    case 'problems':
      return refreshProblems(qc);
    case 'problem':
      // Archived from this tab: its page is closing, and another read would only answer 404.
      if (qc.getMutationCache().find({ mutationKey: ARCHIVE, predicate: (m) => m.state.variables === e.id && m.state.status !== 'error' })) return;
      return void qc.invalidateQueries({ queryKey: keys.problem(e.id) });
    case 'notification':
      return e.userId === myId ? void qc.invalidateQueries({ queryKey: keys.notifications }) : undefined;
    case 'users':
      void qc.invalidateQueries({ queryKey: keys.me });
      return void qc.invalidateQueries({ queryKey: keys.users });
    case 'agents':
      return refresh(keys.agents, keys.providers)(qc);
    case 'settings':
      return refresh(keys.settings, keys.instance, keys.signIn, keys.mail)(qc);
  }
}
