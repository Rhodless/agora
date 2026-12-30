'use client';

import { type QueryClient, type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocale } from 'use-intl';
import { toast } from '@/components/ui/toast';
import { curly } from '@/lib/debate';
import { common, noteText, useT } from '@/lib/i18n';
import type { Author } from '@/lib/people';
import { navigate } from '@/lib/router';
import { forget, keepFor } from '@/lib/storage';
import type {
  Agent,
  AgentPatch,
  Credentials,
  Debate,
  DecisionInput,
  Event,
  GoAgain,
  LinkInfo,
  LinkUse,
  Me,
  MePatch,
  NewAgent,
  NewKey,
  NewLink,
  NewProvider,
  NewQuestion,
  Note,
  Person,
  PersonPatch,
  Provider,
  Question,
  QuestionSummary,
  ApiError as Refusal,
  Settings,
  SettingsPatch,
  SignIn,
} from '../types';
import { after } from './events';
import { optimistic, reread } from './optimistic';

// Every request of the web app, and what it keeps of the answers.

/* ---------- Requests ---------- */

/** A refused request. `message` is ready to show, in the reader's language. */
export class ApiError extends Error {
  constructor(
    public note: Note,
    public status: number,
  ) {
    super(noteText(note));
  }
}

/** The session is over, here or because an admin ended it. */
export const isSignedOut = (e: unknown) => e instanceof ApiError && e.note.code === 'signed_out';

/** The server answered no: asking again changes nothing. */
export const isRefusal = (e: unknown): e is ApiError => e instanceof ApiError && e.status >= 400 && e.status < 500;

async function api<T>(path: string, init: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const { body, method = body === undefined ? 'GET' : 'POST', signal } = init;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      signal,
      ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError({ code: 'unreachable', params: {} }, 0);
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text, path.startsWith('/questions') ? curly : undefined);
  } catch {
    // Nothing to read: a 204, or something that is not Agora.
  }
  if (!res.ok) throw new ApiError((data as Refusal | null)?.error ?? { code: 'internal', params: {} }, res.status);
  return data as T;
}

const keys = {
  me: ['me'],
  people: ['people'],
  link: (token: string) => ['link', token],
  settings: ['settings'],
  providers: ['providers'],
  agents: ['agents'],
  questions: ['questions'],
  deleted: ['deleted'],
  search: ['search'],
  question: (number: number) => ['question', number],
  signIn: (providerId: string) => ['signIn', providerId],
} as const;

/* ---------- Reads ---------- */

/** Whether people sign in here, and who has: nothing can be drawn before. Asked for until the server answers. */
export function useMe() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: keys.me,
    queryFn: () => readMe(qc),
    retry: false,
    // While nobody has an account, the page also waits for the first one.
    refetchInterval: ({ state }) => (!state.data || state.data.empty ? 1500 : false),
  });
}
async function readMe(qc: QueryClient): Promise<Me> {
  const me = await api<Me>('/me');
  const before = qc.getQueryData<Me>(keys.me)?.person;
  // What was read for one person is not for the next one.
  if (before && before.id !== me.person?.id) qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
  if (me.person) keepFor(me.person.id);
  return me;
}
/** May change the people and the models. Where nobody signs in, whoever is there may. */
export function useAdmin() {
  const { data: me } = useMe();
  return !!me && (!me.accounts || !!me.person?.admin);
}
/** Everyone who has an account, the removed ones last. Nothing where nobody signs in. */
export const usePeople = () =>
  useQuery({
    queryKey: keys.people,
    queryFn: () => api<Person[]>('/people'),
    enabled: !!useMe().data?.accounts,
  });
/** Gives who did something, from the id that the server keeps. */
export function useAuthor() {
  const t = useT('common');
  const { data: me } = useMe();
  const { data: people } = usePeople();
  return (id: string | null): Author => {
    if (!me?.accounts) return { who: 'you', id: '', name: t('you') };
    if (id === null) return { who: 'nobody', id: '', name: t('nobody') };
    return { who: 'person', id, name: people?.find((p) => p.id === id)?.name ?? '…' };
  };
}
/** What a link opens. An error that is a refusal says that it no longer works. */
export const useLink = (token: string) =>
  useQuery({ queryKey: keys.link(token), queryFn: () => api<LinkInfo>(`/links/${encodeURIComponent(token)}`) });

const settingsQuery = { queryKey: keys.settings, queryFn: () => api<Settings>('/settings') };
/** Nothing can be drawn without the language: they are asked for until the server answers. */
export const useSettings = (enabled = true) =>
  useQuery({
    ...settingsQuery,
    enabled,
    retry: false,
    refetchInterval: ({ state }) => (state.data ? false : 1500),
  });
/** The plans found on this computer and the API keys, with their state and their models. */
export const useProviders = () => useQuery({ queryKey: keys.providers, queryFn: () => api<Provider[]>('/providers') });
/** On a first start the server is still looking for the plans of this computer. It adds the models itself. */
export const looking = (agents: Agent[], providers: Provider[]) =>
  !agents.length && (!providers.length || providers.some((p) => p.state === 'unchecked'));
/** In order. The removed ones come last, with `deleted`: the debates they took part in still name them. */
export const useAgents = () => useQuery({ queryKey: keys.agents, queryFn: () => api<Agent[]>('/agents') });

/** Gives the name and the maker of a model from its id, even once it is removed. */
export function useWho() {
  const { data } = useAgents();
  return (id: string): Pick<Agent, 'id' | 'name' | 'vendor'> =>
    data?.find((a) => a.id === id) ?? { id, name: '…', vendor: 'custom' };
}

/** "Claude, GPT and Muse", from their ids. */
export function useNames() {
  const who = useWho();
  // American English would write "Claude, GPT, and Muse".
  const list = new Intl.ListFormat(useLocale() === 'en' ? 'en-GB' : 'fr');
  return (ids: string[]) => list.format(ids.map((id) => who(id).name));
}

/** The last changed first. */
export const useQuestions = () =>
  useQuery({ queryKey: keys.questions, queryFn: () => api<QuestionSummary[]>('/questions') });
/** The last deleted first. */
export const useDeletedQuestions = () =>
  useQuery({ queryKey: keys.deleted, queryFn: () => api<QuestionSummary[]>('/questions?deleted=true') });
/** Asks nothing while `words` is empty, and keeps the results on screen while the next ones come. */
export const useSearch = (words: string) =>
  useQuery({
    queryKey: [...keys.search, words],
    queryFn: () => api<QuestionSummary[]>(`/questions?q=${encodeURIComponent(words)}`),
    enabled: words.trim() !== '',
    placeholderData: (before) => before,
  });
export const useQuestion = (number: number) =>
  useQuery({ queryKey: keys.question(number), queryFn: () => readQuestion(number) });

/** Events that come while a question is read. The answer may be older than them. */
const reading = new Set<Event[]>();
async function readQuestion(number: number): Promise<Question> {
  const missed: Event[] = [];
  reading.add(missed);
  try {
    const answer = await api<Question>(`/questions/${number}`);
    const now = missed.reduce<Question | null>((q, e) => q && after(q, e), answer);
    return now ?? (await readQuestion(number));
  } finally {
    reading.delete(missed);
  }
}

/** Address of the file that shows a question and its debates to someone who does not have Agora. */
export const exportUrl = (q: QuestionSummary) => `/api/questions/${q.number}/export`;

/* ---------- Writes ---------- */

const fail = (e: Error) => toast(e instanceof ApiError ? e.message : noteText({ code: 'internal', params: {} }));

/** A write, then what it changed is read again. A refusal is said in a toast. */
function useWrite<V, R>(send: (v: V) => Promise<R>, ...changed: QueryKey[]) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: send, onSuccess: () => reread(qc, ...changed), onError: fail });
}

/** A write shown at once by `paint`. A refusal is said in a toast, and undone. */
function useOptimistic<V, R>(
  touched: (v: V) => QueryKey[],
  paint: (qc: QueryClient, v: V) => void,
  send: (v: V) => Promise<R>,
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

/* People */

/** The session is open. What the app needs first is read before the form leaves: the page is never blank. */
async function enter(qc: QueryClient) {
  await qc.prefetchQuery(settingsQuery);
  await qc.refetchQueries({ queryKey: keys.me });
}
/** The form shows the refusal, as in the next two that send a password: no toast. */
export function useEnter() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (credentials: Credentials) => api<Person>('/sign-in', { body: credentials }),
    onSuccess: () => enter(qc),
  });
}
/** Creates an account, or changes a password, and signs in. */
export function useJoin(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (use: LinkUse) => api<Person>(`/links/${encodeURIComponent(token)}`, { body: use }),
    onSuccess: async () => (await enter(qc), navigate('/', { replace: true })),
  });
}
/** Nothing of what was read or typed stays in this tab: the page is loaded again. */
export const useLeave = () =>
  useMutation({
    mutationFn: () => api<void>('/sign-out', { method: 'POST' }),
    onSuccess: () => (forget(), location.replace('/')),
    onError: fail,
  });
export function usePatchMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: MePatch) => api<Person>('/me', { method: 'PATCH', body: patch }),
    onSuccess: () => reread(qc, keys.me, keys.people),
  });
}
/** Replaces the one before. It is only in this answer. */
export const useNewKey = () => useWrite((_: void) => api<NewKey>('/me/key', { method: 'POST' }), keys.me);
export const useDeleteKey = () => useWrite((_: void) => api<void>('/me/key', { method: 'DELETE' }), keys.me);

/** A link to send: for `person` to choose a new password, else for anyone to create an account. Only in this answer. */
export const useNewLink = (person?: Person) =>
  useWrite((_: void) => api<NewLink>(person ? `/people/${person.id}/link` : '/people/link', { method: 'POST' }));
export const usePatchPerson = () =>
  useWrite(
    ({ id, admin }: Pick<Person, 'id' | 'admin'>) =>
      api<Person>(`/people/${id}`, { method: 'PATCH', body: { admin } satisfies PersonPatch }),
    keys.people,
  );
export const useRemovePerson = () =>
  useWrite((id: string) => api<void>(`/people/${id}`, { method: 'DELETE' }), keys.people);

/* Questions */

/** Creates the question and starts its debate. Then go to `/q/{number}`. The form shows the refusal: no toast. */
export function useAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (question: NewQuestion) => api<Question>('/questions', { body: question }),
    // Drawn at once, then read again: its debate has moved on since.
    onSuccess: (q) => (qc.setQueryData(keys.question(q.number), q), reread(qc, keys.question(q.number))),
  });
}
/** Starts another debate. With one agent, it only answers. */
export const useGoAgain = (q: QuestionSummary) =>
  useWrite((again: GoAgain) => api<Debate>(`/questions/${q.id}/debates`, { body: again }), keys.question(q.number));
/** What was said is kept. */
export const useStopDebate = () => useWrite((d: Debate) => api<void>(`/debates/${d.id}/stop`, { method: 'POST' }));

function editQuestion(qc: QueryClient, q: Question, patch: Partial<Question>) {
  qc.setQueryData<Question>(keys.question(q.number), (old) => old && { ...old, ...patch });
}
/** An option (`choice`, with an empty `text`), or the person's own words. */
export function useDecide(q: Question) {
  const { data: me } = useMe();
  return useOptimistic(
    () => [keys.question(q.number)],
    (qc, { text, choice }) => {
      const debate = q.debates.find((d) => d.id === choice?.debateId);
      const option = choice && debate?.result?.options[choice.option]?.title;
      const decision = text.trim() || option || null;
      editQuestion(qc, q, {
        state: 'decided',
        decision,
        decisionFrom: choice ?? null,
        decidedAt: Date.now(),
        decidedBy: me?.person?.id ?? null,
      });
    },
    (decision: DecisionInput) => api<Question>(`/questions/${q.id}/decision`, { method: 'PUT', body: decision }),
  );
}
export const useUndecide = (q: Question) =>
  useOptimistic(
    () => [keys.question(q.number)],
    (qc) =>
      editQuestion(qc, q, { state: 'your_turn', decision: null, decisionFrom: null, decidedAt: null, decidedBy: null }),
    (_: void) => api<Question>(`/questions/${q.id}/decision`, { method: 'DELETE' }),
  );

export const useRestoreQuestion = () =>
  useWrite((q: QuestionSummary) => api<Question>(`/questions/${q.id}/restore`, { method: 'POST' }));
/** Out of the list at once, with "Undo" for a while. After that, it is among the deleted questions. */
export function useDeleteQuestion() {
  const restore = useRestoreQuestion();
  return useOptimistic(
    () => [keys.questions],
    (qc, q) => qc.setQueryData<QuestionSummary[]>(keys.questions, (l) => l?.filter((x) => x.id !== q.id)),
    async (q: QuestionSummary) => {
      await api<void>(`/questions/${q.id}`, { method: 'DELETE' });
      toast(common('questionDeleted'), { label: common('undo'), onClick: () => restore.mutate(q) });
    },
  );
}
/** Only a deleted question can be erased. Nothing brings it back. */
export const useForgetQuestion = () =>
  useWrite((q: QuestionSummary) => api<void>(`/questions/${q.id}/forever`, { method: 'DELETE' }));

/* Settings and models */

export const usePatchSettings = () =>
  useOptimistic(
    () => [keys.settings],
    (qc, patch) => qc.setQueryData<Settings>(keys.settings, (s) => s && { ...s, ...patch }),
    (patch: SettingsPatch) => api<Settings>('/settings', { method: 'PATCH', body: patch }),
  );

/**
 * A new key, or another one for `of`. The form shows the refusal under its field: no toast. A key can take 20 seconds to
 * check: abort `signal` when the form closes, and nothing is saved.
 */
export function useSaveKey(of?: Provider) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ signal, ...body }: NewProvider & { signal: AbortSignal }) =>
      of
        ? api<Provider>(`/providers/${of.id}`, { method: 'PATCH', body: { key: body.key }, signal })
        : api<Provider>('/providers', { body, signal }),
    onSuccess: () => reread(qc, keys.providers, keys.agents),
  });
}
export const useDeleteProvider = () =>
  useWrite((id: string) => api<void>(`/providers/${id}`, { method: 'DELETE' }), keys.providers);
/** Forgets a key with the models that use it: it cannot go while one does. */
export const useForgetKey = () =>
  useWrite(
    async ({ id, agents }: { id: string; agents: Agent[] }) => {
      for (const a of agents) if (a.providerId === id) await api<void>(`/agents/${a.id}`, { method: 'DELETE' });
      await api<void>(`/providers/${id}`, { method: 'DELETE' });
    },
    keys.providers,
    keys.agents,
  );
/** Asks a provider for its state and its models. It costs nothing. */
export const useRefreshProvider = () =>
  useWrite((id: string) => api<Provider>(`/providers/${id}/refresh`, { method: 'POST' }), keys.providers, keys.agents);

/** Starts to sign in to a plan, or comes back to what is under way. The window shows the refusal: no toast. */
export function useStartSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<SignIn>(`/providers/${id}/sign-in`, { method: 'POST' }),
    // Drawn at once, then read again: the tool has moved on since.
    onSuccess: (s, id) => (qc.setQueryData(keys.signIn(id), s), reread(qc, keys.signIn(id))),
  });
}
/**
 * Where it is. `undefined` until it starts here, `null` once someone signed out elsewhere. A window that is closing (`open`)
 * keeps what it shows.
 */
export const useSignIn = (id: string, open: boolean) =>
  useQuery({
    queryKey: keys.signIn(id),
    queryFn: () =>
      api<SignIn>(`/providers/${id}/sign-in`).catch((e) => {
        if (isRefusal(e)) return null;
        throw e;
      }),
    enabled: ({ state }) => open && state.data !== undefined,
    gcTime: 0,
  });
/** What the tool asked for: most often, the code that the page of the company gave. */
export const useAnswerSignIn = (id: string) =>
  useMutation({
    mutationFn: (text: string) => api<unknown>(`/providers/${id}/sign-in/answer`, { body: { text } }),
  });
export const useSignOut = () =>
  useWrite((id: string) => api<unknown>(`/providers/${id}/sign-out`, { method: 'POST' }), keys.providers, keys.agents);

export const useCreateAgent = () => useWrite((agent: NewAgent) => api<Agent>('/agents', { body: agent }), keys.agents);
export const usePatchAgent = () =>
  useOptimistic(
    () => [keys.agents],
    (qc, { id, ...patch }) =>
      qc.setQueryData<Agent[]>(keys.agents, (l) => l?.map((a) => (a.id === id ? { ...a, ...patch } : a))),
    ({ id, ...patch }: AgentPatch & { id: string }) => api<Agent>(`/agents/${id}`, { method: 'PATCH', body: patch }),
  );
export const useDeleteAgent = () =>
  useWrite((id: string) => api<void>(`/agents/${id}`, { method: 'DELETE' }), keys.agents);

/* ---------- Live events ---------- */

/** The stream ended: the session may be over. */
export const rereadMe = (qc: QueryClient) => reread(qc, keys.me);

/** Reads everything on screen again. What is being read now may already be out of date: it starts over. */
export const rereadAll = (qc: QueryClient) => void qc.cancelQueries().then(() => reread(qc, []));

export function receive(qc: QueryClient, e: Event) {
  reading.forEach((missed) => missed.push(e));
  for (const [key, q] of qc.getQueriesData<Question>({ queryKey: ['question'] })) {
    const now = q && after(q, e);
    if (now === null) reread(qc, key);
    else if (now !== q) qc.setQueryData(key, now);
  }
  switch (e.type) {
    case 'question':
      return reread(qc, keys.questions, keys.deleted, keys.search);
    case 'gone':
      return reread(qc, keys.deleted, ['question']);
    case 'agents':
      return reread(qc, keys.agents);
    case 'providers':
      return reread(qc, keys.providers);
    case 'sign_in':
      return reread(qc, keys.signIn(e.providerId));
    case 'settings':
      return reread(qc, keys.settings);
    case 'people':
      // Someone may have made this person an admin, or removed them.
      return reread(qc, keys.people, keys.me);
    case 'resync':
      return rereadAll(qc);
  }
}
