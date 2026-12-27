import { type Event, type Message, MESSAGE_PAGE as PAGE, type Thread } from '../types.ts';

export type { Thread };

// Cache of messages: pure functions, tested with node --test. The hooks are in api.ts.

export type Change = Extract<Event, { type: 'message' | 'message_removed' }>;

const isTmp = (m: Message) => m.id.startsWith('tmp-');

function put(list: Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id);
  if (i >= 0) return list.with(i, m);
  // My message can come back through the stream before the reply to its own request: it takes the place of the optimistic one instead of showing twice.
  const mine = isTmp(m) ? -1 : list.findIndex((x) => isTmp(x) && x.authorId === m.authorId && x.text.trim() === m.text);
  return [...(mine < 0 ? list : list.toSpliced(mine, 1)), m].sort((a, b) => a.createdAt - b.createdAt);
}

export function inConversation(list: Message[], problemId: string, c: Change): Message[] {
  if (c.type === 'message_removed') return list.filter((m) => m.id !== c.id);
  const m = c.message;
  if (m.threadId || m.problemId !== problemId) return list;
  // Older than the first one loaded: it will come with its page. Inserting it would make pagination skip everything in between.
  const first = list[0];
  if (first && !isTmp(first) && !isTmp(m) && m.createdAt < first.createdAt) return list;
  return put(list, m);
}

export function inThread(t: Thread, c: Change): Thread {
  if (c.type === 'message_removed') return { ...t, replies: t.replies.filter((m) => m.id !== c.id) };
  if (c.message.id === t.root.id) return { ...t, root: c.message };
  return c.message.threadId === t.root.id ? { ...t, replies: put(t.replies, c.message) } : t;
}

/** Une relecture ne rend que la dernière page : on garde les messages plus anciens déjà chargés, seulement s'ils la rejoignent. */
export function joinPages(loaded: Message[], recent: Message[]): Message[] {
  const at = recent.length < PAGE ? -1 : loaded.findIndex((m) => m.id === recent[0].id);
  return at > 0 ? [...loaded.slice(0, at), ...recent] : recent;
}

const reads = new Set<Change[]>();
/** À appeler pour chaque changement reçu, en plus de l'écrire dans le cache. */
export const passing = (c: Change) => reads.forEach((late) => late.push(c));

/** Une réponse peut dater d'avant un évènement déjà reçu : on rejoue sur elle ce qui est passé pendant son trajet. */
export async function reading<T>(read: () => Promise<T>, replay: (value: T, c: Change) => T): Promise<T> {
  const late: Change[] = [];
  reads.add(late);
  try {
    const value = await read();
    return late.reduce(replay, value);
  } finally {
    reads.delete(late);
  }
}
