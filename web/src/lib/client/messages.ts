import { type Event, type Message, MESSAGE_PAGE as PAGE, type Thread } from '../types.ts';

export type { Thread };

// Cache of messages: pure functions. The hooks are in api.ts.

export type Change = Extract<Event, { type: 'message' | 'message_removed' }>;

const isTmp = (m: Message) => m.id.startsWith('tmp-');

function put(list: Message[], m: Message): Message[] {
  const i = list.findIndex((x) => x.id === m.id);
  if (i >= 0) return list.with(i, m);
  // My message can come back through the stream before the reply to its own request: it takes the place of the
  // optimistic one instead of showing twice.
  const mine = isTmp(m) ? -1 : list.findIndex((x) => isTmp(x) && x.authorId === m.authorId && x.text.trim() === m.text);
  return [...(mine < 0 ? list : list.toSpliced(mine, 1)), m].sort((a, b) => a.createdAt - b.createdAt);
}

export function inConversation(list: Message[], problemId: string, c: Change): Message[] {
  if (c.type === 'message_removed') return list.filter((m) => m.id !== c.id);
  const m = c.message;
  if (m.threadId || m.problemId !== problemId) return list;
  // Older than the first one loaded: it will come with its page. Inserting it would make pagination skip everything in
  // between.
  const first = list[0];
  if (first && !isTmp(first) && !isTmp(m) && m.createdAt < first.createdAt) return list;
  return put(list, m);
}

export function inThread(t: Thread, c: Change): Thread {
  // The root is gone too when it had no reply: the panel says so, instead of offering to answer a message nobody can
  // see.
  if (c.type === 'message_removed' && c.id === t.root.id) return { ...t, root: { ...t.root, deleted: true, text: '' } };
  if (c.type === 'message_removed') return { ...t, replies: t.replies.filter((m) => m.id !== c.id) };
  if (c.message.id === t.root.id) return { ...t, root: c.message };
  return c.message.threadId === t.root.id ? { ...t, replies: put(t.replies, c.message) } : t;
}

/**
 * The message once this person's reaction is there, or gone. The first one of an emoji adds it, the last one takes it
 * away.
 */
export function withReaction(m: Message, userId: string, emoji: string, on: boolean): Message {
  const known = m.reactions.some((r) => r.emoji === emoji);
  const reactions = known || !on ? m.reactions : [...m.reactions, { emoji, userIds: [] }];
  return {
    ...m,
    reactions: reactions
      .map((r) => {
        if (r.emoji !== emoji) return r;
        const others = r.userIds.filter((id) => id !== userId);
        return { ...r, userIds: on ? [...others, userId] : others };
      })
      .filter((r) => r.userIds.length > 0),
  };
}

/** A new read only returns the last page: the older messages already loaded stay, as long as they join it. */
export function joinPages(loaded: Message[], recent: Message[]): Message[] {
  const at = recent.length < PAGE ? -1 : loaded.findIndex((m) => m.id === recent[0]?.id);
  return at > 0 ? [...loaded.slice(0, at), ...recent] : recent;
}

const reads = new Set<Change[]>();
/** To call for every change received, on top of writing it in the cache. */
export const passing = (c: Change) => reads.forEach((late) => late.push(c));

/** A response can be older than an event already received: what happened on its way is replayed on it. */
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

/**
 * Who will read a message that calls no agent, in the thread of a debate: the agents when the next round starts, the
 * one that writes the consensus, or nobody. Each reads the thread once, before writing.
 */
export function debateReaders({ root, replies }: Thread): 'round' | 'consensus' | 'nobody' | undefined {
  const debate = [root, ...replies].findLast((m) => m.debate)?.debate;
  if (!debate) return;
  if (debate.status !== 'running') return 'nobody';
  return debate.round < debate.rounds ? 'round' : 'consensus';
}

/**
 * The run that came after `m` for the same request: a newer debate, or the answer obtained after a refusal. Nothing is
 * left to retry in `m`.
 */
export function newerRun(m: Message, list: Message[] = []): string | undefined {
  if (!m.replyTo || m.authorKind !== 'system') return;
  return list.findLast(
    (o) =>
      o.replyTo === m.replyTo &&
      o.createdAt > m.createdAt &&
      !o.deleted &&
      (m.kind !== 'debate' || o.kind === 'debate'),
  )?.id;
}
