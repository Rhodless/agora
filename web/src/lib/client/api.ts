'use client';

import { type QueryClient, type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@/components/ui/toast';
import { common, noteText } from '@/lib/i18n';
import type {
  AdoptInput,
  Agent,
  AgentPatch,
  ApiToken,
  BodySaved,
  BodyUpdate,
  CreatedToken,
  Draft,
  Event,
  FavoriteInput,
  Instance,
  Invited,
  InviteLink,
  Labels,
  MailSettings,
  MailTest,
  MailUpdate,
  MarkRead,
  MemberPatch,
  MePatch,
  Message,
  MessageEdit,
  NewAgent,
  NewDraft,
  NewMember,
  NewMessage,
  NewPriority,
  NewStatus,
  NewToken,
  Note,
  Notification,
  Priority,
  PriorityPatch,
  ProblemDetail,
  ProblemPatch,
  ProblemSummary,
  Provider,
  ReactionInput,
  ApiError as Refusal,
  SearchResults,
  Settings,
  SettingsPatch,
  SignIn,
  SignInUpdate,
  Solution,
  SolutionPatch,
  Status,
  StatusPatch,
  User,
  Vote,
  VoteInput,
} from '../types';
import { patchPriority, patchStatus } from './labels';
import {
  type Change,
  inConversation,
  inThread,
  joinPages,
  passing,
  reading,
  type Thread,
  withReaction,
} from './messages';
import { optimistic, reread } from './optimistic';
import { patchSolution } from './solutions';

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

export async function api<T>(
  path: string,
  init?: { method?: string; body?: unknown; signal?: AbortSignal },
): Promise<T> {
  // A picture goes as it is, everything else as JSON.
  const file = init?.body instanceof Blob ? init.body : undefined;
  const body = file ?? (init?.body === undefined ? undefined : JSON.stringify(init.body));
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init?.method ?? (body === undefined ? 'GET' : 'POST'),
      headers: body === undefined ? undefined : { 'content-type': file?.type ?? 'application/json' },
      body,
      signal: init?.signal,
      // A short write outlives the tab. Browsers refuse more than 64 KB in flight, all requests together.
      keepalive: typeof body === 'string' && body.length < 8000,
    });
  } catch {
    throw new ApiError({ code: 'unreachable', params: {} }, 0);
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data as Refusal | null)?.error ?? { code: 'internal', params: {} }, res.status);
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
  labels: ['labels'] as const,
  problems: ['problems'] as const,
  problem: (id: string) => ['problem', id] as const,
  messages: (problemId: string) => ['messages', problemId] as const,
  thread: (rootId: string) => ['thread', rootId] as const,
  notifications: ['notifications'] as const,
};

/* ---------- Reads ---------- */

// Nothing can be drawn without these two: they are asked for until the server answers.
const vital = {
  staleTime: Infinity,
  retry: (_: number, e: Error) => !isRefusal(e),
  retryDelay: (n: number) => Math.min(1000 * (n + 1), 5000),
};
export const useInstance = () =>
  useQuery({ queryKey: keys.instance, queryFn: () => api<Instance>('/instance'), ...vital });
export const useMe = ({ enabled = true } = {}) =>
  useQuery({ queryKey: keys.me, queryFn: () => api<User>('/me'), ...vital, enabled });
export const useUsers = () => useQuery({ queryKey: keys.users, queryFn: () => api<User[]>('/users') });
export const useAgents = () => useQuery({ queryKey: keys.agents, queryFn: () => api<Agent[]>('/agents') });
/** Command line tools found on the host and API keys, with their state and models. */
export const useProviders = () => useQuery({ queryKey: keys.providers, queryFn: () => api<Provider[]>('/providers') });
export const useSignInSettings = () =>
  useQuery({ queryKey: keys.signIn, queryFn: () => api<SignIn>('/settings/sign-in') });
/** `null` when no mail server is set. */
export const useMail = () =>
  useQuery({ queryKey: keys.mail, queryFn: () => api<MailSettings | null>('/settings/mail') });
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: () => api<Settings>('/settings') });
/** Their last use sends no event: read at each visit. */
export const useTokens = () =>
  useQuery({ queryKey: keys.tokens, queryFn: () => api<ApiToken[]>('/tokens'), staleTime: 0 });
/** As the server stores them. To show one, `useLabels` of lib/labels.tsx. */
export const useLabelData = () => useQuery({ queryKey: keys.labels, queryFn: () => api<Labels>('/labels') });
export const useProblems = () =>
  useQuery({ queryKey: keys.problems, queryFn: () => api<ProblemSummary[]>('/problems') });
/** Most recently archived first. Read again with the list of problems, whose key starts this one. */
export const useArchivedProblems = () =>
  useQuery({
    queryKey: [...keys.problems, 'archived'],
    queryFn: () => api<ProblemSummary[]>('/problems?archived=true'),
  });
export const useProblem = (id: string) =>
  useQuery({ queryKey: keys.problem(id), queryFn: () => api<ProblemDetail>(`/problems/${id}`) });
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
  useQuery({
    queryKey: keys.thread(rootId),
    queryFn: () => reading(() => api<Thread>(`/messages/${rootId}/thread`), inThread),
  });
export const useNotifications = () =>
  useQuery({ queryKey: keys.notifications, queryFn: () => api<Notification[]>('/notifications') });
export const useSearch = (q: string) =>
  useQuery({
    // No event says that a result has changed.
    staleTime: 0,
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
    name: (id: string) =>
      id === 'agents'
        ? common('agents')
        : (all.find((a) => a.id === id)?.name ?? users.find((u) => u.id === id)?.name ?? unknown),
  };
}

/* ---------- Writes ---------- */

const fail = (e: unknown) =>
  toast.error(e instanceof ApiError ? e.message : noteText({ code: 'internal', params: {} }));

const refresh =
  (...list: QueryKey[]) =>
  (qc: QueryClient) =>
    reread(qc, ...list);

function useWrite<V, R>(fn: (vars: V) => Promise<R>, after?: (qc: QueryClient, vars: V, result: R) => void) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (r, v) => after?.(qc, v, r), onError: fail });
}

/**
 * A write shown at once: see optimistic.ts. `paint` writes it in the cache, a refusal is said in a toast and undone.
 */
function useOptimistic<V, R>(
  touched: (vars: V) => QueryKey[],
  paint: (qc: QueryClient, vars: V) => void,
  send: (vars: V) => Promise<R>,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) =>
      optimistic(
        qc,
        touched(v),
        () => paint(qc, v),
        () => send(v),
      ),
    onError: fail,
  });
}

export const useCreateProblem = () =>
  useWrite(
    (v: ProblemPatch) => api<ProblemDetail>('/problems', { body: v }),
    (qc, _, p) => {
      qc.setQueryData(keys.problem(p.id), p);
      void qc.invalidateQueries({ queryKey: keys.problems });
    },
  );

/** Changes a problem on its page and in the lists. */
function editProblem(qc: QueryClient, id: string, patch: Partial<ProblemSummary>) {
  qc.setQueryData<ProblemDetail>(keys.problem(id), (p) => p && { ...p, ...patch });
  qc.setQueryData<ProblemSummary[]>(keys.problems, (l) => l?.map((p) => (p.id === id ? { ...p, ...patch } : p)));
}
export const usePatchProblem = () =>
  useOptimistic(
    ({ id }) => [keys.problem(id), keys.problems],
    // The date moves too: sorted by update, the problem takes its place in one go.
    (qc, { id, seen: _, ...patch }) => editProblem(qc, id, { ...patch, updatedAt: Date.now() }),
    ({ id, ...patch }: ProblemPatch & { id: string }) =>
      api<ProblemDetail>(`/problems/${id}`, { method: 'PATCH', body: patch }),
  );

/** Saves the page. 409 when someone else saved in the meantime: the caller decides what to do. */
export const saveBody = (id: string, v: BodyUpdate) =>
  api<BodySaved>(`/problems/${id}/body`, { method: 'PUT', body: v });

const rereadProblem = (qc: QueryClient, id: string) => reread(qc, keys.problem(id), keys.problems);
export const useDeleteProblem = () =>
  useWrite((id: string) => api(`/problems/${id}`, { method: 'DELETE' }), rereadProblem);
export const useRestoreProblem = () =>
  useWrite((id: string) => api(`/problems/${id}/restore`, { body: {} }), rereadProblem);

export const useFavorite = () =>
  useOptimistic(
    ({ id }) => [keys.problem(id), keys.problems],
    (qc, { id, on }) => editProblem(qc, id, { favorite: on }),
    ({ id, on }: FavoriteInput & { id: string }) =>
      api(`/problems/${id}/favorite`, { method: 'PUT', body: { on } satisfies FavoriteInput }),
  );

export function markRead(qc: QueryClient, problemId: string) {
  qc.setQueryData<ProblemSummary[]>(keys.problems, (l) =>
    l?.map((p) => (p.id === problemId ? { ...p, unread: false } : p)),
  );
  void api(`/problems/${problemId}/read`, { method: 'PUT', body: {} }).catch(() => {});
}

const refreshProblem = (qc: QueryClient, v: { problemId: string }) => reread(qc, keys.problem(v.problemId));
const editSolutions = (qc: QueryClient, problemId: string, edit: (l: Solution[]) => Solution[]) =>
  qc.setQueryData<ProblemDetail>(keys.problem(problemId), (p) => p && { ...p, solutions: edit(p.solutions) });
export const useCreateSolution = () =>
  useWrite(
    ({ problemId, ...v }: SolutionPatch & { problemId: string }) =>
      api<Solution>(`/problems/${problemId}/solutions`, { body: v }),
    refreshProblem,
  );
/** With `seen` the server can refuse the text: it shows once it is accepted. The rest shows at once. */
export const usePatchSolution = () =>
  useOptimistic(
    ({ problemId }) => [keys.problem(problemId)],
    (qc, { id, problemId, seen, ...patch }) =>
      void (seen || editSolutions(qc, problemId, (l) => patchSolution(l, id, patch))),
    ({ id, problemId: _p, ...v }: SolutionPatch & { id: string; problemId: string }) =>
      api<Solution>(`/solutions/${id}`, { method: 'PATCH', body: v }),
  );
export const useDeleteSolution = () =>
  useWrite(
    ({ id }: { id: string; problemId: string }) => api(`/solutions/${id}`, { method: 'DELETE' }),
    refreshProblem,
  );
/** `value: null` takes the vote back. */
export const useVote = () =>
  useOptimistic(
    ({ problemId }) => [keys.problem(problemId)],
    (qc, { id, problemId, value, comment = '' }) => {
      const voterId = qc.getQueryData<User>(keys.me)?.id;
      if (!voterId) return;
      const mine: Vote[] = value ? [{ voterKind: 'user', voterId, value, comment, createdAt: Date.now() }] : [];
      editSolutions(qc, problemId, (l) =>
        l.map((s) => (s.id === id ? { ...s, votes: [...s.votes.filter((v) => v.voterId !== voterId), ...mine] } : s)),
      );
    },
    ({ id, value, comment }: Pick<VoteInput, 'value'> & { id: string; problemId: string; comment?: string }) =>
      api(`/solutions/${id}/vote`, { method: 'PUT', body: { value, comment: comment ?? null } satisfies VoteInput }),
  );
/** Adds a debate's proposal to the page, with the agents' votes. */
export const useAdoptProposal = () =>
  useWrite(
    ({ debateId, index }: { debateId: string; problemId: string; index: number }) =>
      api<Solution>(`/debates/${debateId}/adopt`, { body: { index } satisfies AdoptInput }),
    refreshProblem,
  );

/* Statuses and priorities */

export const useCreateStatus = () =>
  useWrite((v: NewStatus) => api<Status>('/statuses', { body: v }), refresh(keys.labels));
export const usePatchStatus = () =>
  useOptimistic(
    () => [keys.labels],
    (qc, { id, ...v }) => qc.setQueryData<Labels>(keys.labels, (l) => l && patchStatus(l, id, v)),
    ({ id, ...v }: StatusPatch & { id: string }) => api<Status>(`/statuses/${id}`, { method: 'PATCH', body: v }),
  );
/** `moveTo` is needed as soon as a problem has it. */
type Removal = { id: string; moveTo?: string };
const without = ({ id, moveTo }: Removal) => id + (moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : '');
export const useDeleteStatus = () =>
  useWrite(
    (v: Removal) => api(`/statuses/${without(v)}`, { method: 'DELETE' }),
    refresh(keys.labels, keys.problems, ['problem']),
  );
export const useCreatePriority = () =>
  useWrite((v: NewPriority) => api<Priority>('/priorities', { body: v }), refresh(keys.labels));
export const usePatchPriority = () =>
  useOptimistic(
    () => [keys.labels],
    (qc, { id, ...v }) => qc.setQueryData<Labels>(keys.labels, (l) => l && patchPriority(l, id, v)),
    ({ id, ...v }: PriorityPatch & { id: string }) => api<Priority>(`/priorities/${id}`, { method: 'PATCH', body: v }),
  );
export const useDeletePriority = () =>
  useWrite(
    (v: Removal) => api(`/priorities/${without(v)}`, { method: 'DELETE' }),
    refresh(keys.labels, keys.problems, ['problem']),
  );

/* A page written by an agent */

const setDraft = (qc: QueryClient, problemId: string, edit: (d: Draft | null) => Draft | null) =>
  qc.setQueryData<ProblemDetail>(keys.problem(problemId), (p) => p && { ...p, draft: edit(p.draft) });
/** Has an agent write the page, or write it again with `answers`. What it writes comes with the live events. */
export const useStartDraft = () =>
  useWrite(
    ({ problemId, ...v }: NewDraft & { problemId: string }) =>
      api<Draft>(`/problems/${problemId}/draft`, { body: v satisfies NewDraft }),
    // Its first words may have come before this answer: they stay.
    (qc, { problemId }, draft) => setDraft(qc, problemId, (d) => (d?.createdAt === draft.createdAt ? d : draft)),
  );
/** Stops the agent. Once it is done, forgets its questions. */
export const useCloseDraft = () =>
  useWrite((problemId: string) => api(`/problems/${problemId}/draft`, { method: 'DELETE' }), rereadProblem);
export const useUndoDraft = () =>
  useWrite(
    (problemId: string) => api<ProblemDetail>(`/problems/${problemId}/draft/undo`, { body: {} }),
    (qc, problemId, p) => {
      qc.setQueryData(keys.problem(problemId), p);
      reread(qc, keys.problems);
    },
  );

/** Optimistic: the message shows at once, then takes the identity given by the server. */
export function useSendMessage(problemId: string, threadId: string | null = null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ text }: { text: string }) =>
      api<Message>(`/problems/${problemId}/messages`, { body: { text, threadId } satisfies NewMessage }),
    onMutate: ({ text }) => {
      // No crypto.randomUUID: it does not exist over plain http on a local network.
      const id = `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const me = qc.getQueryData<User>(keys.me);
      upsertMessage(qc, {
        id,
        problemId,
        threadId,
        text,
        authorKind: 'user',
        authorId: me?.id ?? '',
        kind: 'text',
        status: 'done',
        error: null,
        round: null,
        debate: null,
        replyTo: null,
        reactions: [],
        thread: null,
        createdAt: Date.now(),
        editedAt: null,
        deleted: false,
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
  useWrite(
    ({ id, text }: { id: string; text: string }) =>
      api<Message>(`/messages/${id}`, { method: 'PATCH', body: { text } satisfies MessageEdit }),
    (qc, _, m) => upsertMessage(qc, m),
  );
export const useDeleteMessage = () => useWrite((id: string) => api(`/messages/${id}`, { method: 'DELETE' }));
/** Optimistic: a reaction answers the finger. `on`: whether it is there afterwards. */
export function useReact() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ message: m, emoji, on }: ReactionInput & { message: Message }) =>
      api<Message>(`/messages/${m.id}/reaction`, { method: 'PUT', body: { emoji, on } satisfies ReactionInput }),
    onMutate: ({ message, emoji, on }) => {
      const me = qc.getQueryData<User>(keys.me)?.id;
      if (me) editMessage(qc, message, (m) => withReaction(m, me, emoji, on));
    },
    onSuccess: (m) => upsertMessage(qc, m),
    onError: (e, { message }) => {
      refresh(keys.messages(message.problemId), keys.thread(message.threadId ?? message.id))(qc);
      fail(e);
    },
  });
}
/** Stops an answer, or the whole debate when the message is its card. */
export const useStopMessage = () => useWrite((id: string) => api(`/messages/${id}/stop`, { body: {} }));
export const useRetryMessage = () => useWrite((id: string) => api(`/messages/${id}/retry`, { body: {} }));

export const useMarkNotifications = () =>
  useWrite((v: MarkRead) => api('/notifications', { method: 'PATCH', body: v }), refresh(keys.notifications));

/* Accounts */

/** Ends the session, or says why not and returns false. Full reload: nothing of this account stays in memory. */
export const signOut = () =>
  api('/auth/logout', { body: {} }).then(
    () => ((location.href = '/sign-in'), true),
    (e) => (fail(e), false),
  );

/** `emailed`: the invitation went out by email; otherwise `link` is for the admin to pass on. */
export const useInvite = () => useWrite((v: NewMember) => api<Invited>('/users', { body: v }), refresh(keys.users));
export const usePatchUser = () =>
  useWrite(
    ({ id, ...v }: MemberPatch & { id: string }) => api<User>(`/users/${id}`, { method: 'PATCH', body: v }),
    (qc, _, u) => {
      qc.setQueryData<User[]>(keys.users, (l) => l?.map((x) => (x.id === u.id ? u : x)));
      reread(qc, keys.users);
    },
  );
export const useDeleteUser = () =>
  useWrite((id: string) => api(`/users/${id}`, { method: 'DELETE' }), refresh(keys.users));
export const useUserLink = () => useWrite((id: string) => api<InviteLink>(`/users/${id}/link`, { body: {} }));
/** The avatar reads the directory, the rest reads `me`: both change together. */
export const usePatchMe = () =>
  useOptimistic(
    () => [keys.me, keys.users],
    (qc, v) => {
      const id = qc.getQueryData<User>(keys.me)?.id;
      qc.setQueryData<User>(keys.me, (me) => me && { ...me, ...v });
      qc.setQueryData<User[]>(keys.users, (l) => l?.map((u) => (u.id === id ? { ...u, ...v } : u)));
    },
    (v: Omit<MePatch, 'password'>) => api<User>('/me', { method: 'PATCH', body: v }),
  );

/** Takes the picture while it is still being prepared, so that the wait shows as one. */
export const useSetAvatar = () =>
  useWrite(
    async (picture: Promise<Blob>) => api<User>('/me/avatar', { method: 'PUT', body: await picture }),
    (qc, _, me) => {
      qc.setQueryData(keys.me, me);
      qc.setQueryData<User[]>(keys.users, (l) => l?.map((u) => (u.id === me.id ? me : u)));
    },
  );
export const useDeleteAvatar = () =>
  useWrite((_: void) => api('/me/avatar', { method: 'DELETE' }), refresh(keys.me, keys.users));

/** `secret` is only returned here: copy it at once. */
export const useCreateToken = () =>
  useWrite((v: NewToken) => api<CreatedToken>('/tokens', { body: v }), refresh(keys.tokens));
export const useDeleteToken = () =>
  useWrite((id: string) => api(`/tokens/${id}`, { method: 'DELETE' }), refresh(keys.tokens));

/* Setup and workspace */

export const useFinishSetup = () => useWrite((_: void) => api('/setup/finish', { body: {} }), refresh(keys.instance));
export const usePatchSettings = () =>
  useOptimistic(
    () => [keys.settings, keys.instance],
    (qc, v) => {
      qc.setQueryData<Settings>(keys.settings, (s) => s && { ...s, ...v });
      qc.setQueryData<Instance>(
        keys.instance,
        (i) => i && { ...i, name: v.workspaceName ?? i.name, locale: v.locale ?? i.locale },
      );
    },
    (v: SettingsPatch) => api<Settings>('/settings', { method: 'PATCH', body: v }),
  );
export const useSaveSignIn = () =>
  useWrite(
    (v: SignInUpdate) => api<SignIn>('/settings/sign-in', { method: 'PUT', body: v }),
    refresh(keys.signIn, keys.instance, keys.me, keys.users),
  );
export const useSaveMail = () =>
  useWrite(
    (v: MailUpdate) => api<MailSettings>('/settings/mail', { method: 'PUT', body: v }),
    refresh(keys.mail, keys.signIn, keys.instance),
  );
export const useDeleteMail = () =>
  useWrite((_: void) => api('/settings/mail', { method: 'DELETE' }), refresh(keys.mail, keys.signIn, keys.instance));
/** Without the toast on error: the form shows the answer of the mail server beside its fields. */
export const useTestMail = () => useMutation({ mutationFn: (v: MailTest) => api('/settings/mail/test', { body: v }) });

/* Models and agents */

const putProvider = (qc: QueryClient, _: unknown, p: Provider) => {
  qc.setQueryData<Provider[]>(
    keys.providers,
    (l) => l && (l.some((x) => x.id === p.id) ? l.map((x) => (x.id === p.id ? p : x)) : [...l, p]),
  );
  reread(qc, keys.agents);
};
export const useDeleteProvider = () =>
  useWrite((id: string) => api(`/providers/${id}`, { method: 'DELETE' }), refresh(keys.providers, keys.agents));
/** Asks one provider for its state and models. Spends no token. */
export const useRefreshProvider = () =>
  useWrite((id: string) => api<Provider>(`/providers/${id}/refresh`, { body: {} }), putProvider);
export const useRefreshProviders = () =>
  useWrite((_: void) => api<Provider[]>('/providers/refresh', { body: {} }), refresh(keys.providers, keys.agents));
export const useCreateAgent = () =>
  useWrite((v: NewAgent) => api<Agent>('/agents', { body: v }), refresh(keys.agents, keys.settings));
export const usePatchAgent = () =>
  useOptimistic(
    () => [keys.agents],
    (qc, { id, ...v }) => {
      // Its mark follows the provider, as on the server.
      const vendor =
        v.providerId && qc.getQueryData<Provider[]>(keys.providers)?.find((p) => p.id === v.providerId)?.vendor;
      qc.setQueryData<Agent[]>(keys.agents, (l) =>
        l?.map((a) => (a.id === id ? { ...a, ...v, ...(vendor && { vendor }) } : a)),
      );
    },
    ({ id, ...v }: AgentPatch & { id: string }) => api<Agent>(`/agents/${id}`, { method: 'PATCH', body: v }),
  );
/** One agent has moved: `order` holds every id in its new place. The server shifts the others by itself. */
export const useMoveAgent = () =>
  useOptimistic(
    () => [keys.agents],
    (qc, { order }) =>
      qc.setQueryData<Agent[]>(keys.agents, (l) =>
        l?.map((a) => (a.deleted ? a : { ...a, position: order.indexOf(a.id) })),
      ),
    ({ id, order }: { id: string; order: string[] }) =>
      api<Agent>(`/agents/${id}`, { method: 'PATCH', body: { position: order.indexOf(id) } satisfies AgentPatch }),
  );
export const useDeleteAgent = () =>
  useWrite((id: string) => api(`/agents/${id}`, { method: 'DELETE' }), refresh(keys.agents, keys.settings));

/* ---------- Cache and live events ---------- */

/** Writes a change in the conversation and the thread it touches, and tells the reads in flight. */
function change(qc: QueryClient, c: Change) {
  passing(c);
  const { problemId, threadId } = c.type === 'message' ? c.message : c;
  if (!threadId) qc.setQueryData<Message[]>(keys.messages(problemId), (l) => l && inConversation(l, problemId, c));
  qc.setQueryData<Thread>(
    keys.thread(threadId ?? (c.type === 'message' ? c.message.id : c.id)),
    (t) => t && inThread(t, c),
  );
}
/** Changes one message wherever it is shown: in the conversation, in its thread, or at the top of its own. */
function editMessage(
  qc: QueryClient,
  { id, problemId, threadId }: Pick<Message, 'id' | 'problemId' | 'threadId'>,
  edit: (m: Message) => Message,
) {
  const one = (m: Message) => (m.id === id ? edit(m) : m);
  if (!threadId) qc.setQueryData<Message[]>(keys.messages(problemId), (l) => l?.map(one));
  qc.setQueryData<Thread>(keys.thread(threadId ?? id), (t) => t && { root: one(t.root), replies: t.replies.map(one) });
}
const upsertMessage = (qc: QueryClient, message: Message) => change(qc, { type: 'message', message });
const removeMessage = (qc: QueryClient, id: string, problemId: string, threadId: string | null) =>
  change(qc, { type: 'message_removed', id, problemId, threadId });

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
let waiting = false;
/** A debate sends dozens of events: the list is read at once, then every 400 ms at most. */
function refreshProblems(qc: QueryClient) {
  if (waiting) return;
  waiting = true;
  window.setTimeout(
    () => {
      waiting = false;
      due = Date.now() + 400;
      reread(qc, keys.problems);
    },
    Math.max(0, due - Date.now()),
  );
}

export function applyEvent(qc: QueryClient, e: Event, myId: string | undefined) {
  switch (e.type) {
    case 'message':
    case 'message_removed':
      return change(qc, e);
    case 'delta':
      return editMessage(qc, e, (m) => ({ ...m, status: 'streaming', text: m.text + e.text }));
    case 'draft':
      // Written: the title, the text and the questions come together, in one read.
      if (e.draft?.status === 'done') return reread(qc, keys.problem(e.problemId));
      return setDraft(qc, e.problemId, () => e.draft);
    case 'draft_delta':
      return setDraft(qc, e.problemId, (d) => d && { ...d, text: d.text + e.text });
    // A status that changes stage dates or undates the decision of its problems.
    case 'labels':
      return reread(qc, keys.labels, ['problem']);
    case 'problems':
      return refreshProblems(qc);
    case 'problem':
      return reread(qc, keys.problem(e.id));
    case 'notification':
      return e.userId === myId ? reread(qc, keys.notifications) : undefined;
    case 'users':
      return reread(qc, keys.me, keys.users);
    case 'agents':
      return reread(qc, keys.agents, keys.providers);
    case 'settings':
      return reread(qc, keys.settings, keys.instance, keys.signIn, keys.mail);
  }
}
