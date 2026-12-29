import type { Event, Question, Turn } from '../types';

/** Replaces the one that has the same id, or adds it at the end. */
const put = <T extends { id: string }>(list: T[], item: T): T[] =>
  list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item];

/**
 * A question once an event has happened. The same object when the event says nothing new about it, `null` when it says
 * that something is missing here: the question has to be read again.
 */
export function after(q: Question, e: Event): Question | null {
  switch (e.type) {
    case 'question':
      if (e.question.id !== q.id || e.question.updatedAt < q.updatedAt) return q;
      // A summary has neither the context nor where the decision comes from.
      return e.question.updatedAt > q.updatedAt ? null : { ...q, ...e.question };
    case 'debate':
      return e.debate.questionId === q.id ? { ...q, debates: put(q.debates, e.debate) } : q;
    case 'turn':
      if (e.turn.questionId !== q.id) return q;
      if (!q.debates.some((d) => d.id === e.turn.debateId)) return null;
      return {
        ...q,
        debates: q.debates.map((d) => (d.id === e.turn.debateId ? { ...d, turns: put(d.turns, e.turn) } : d)),
      };
    case 'delta': {
      const turn = q.debates.find((d) => d.id === e.debateId)?.turns.find((t) => t.id === e.turnId);
      const longer = turn && grown(turn, e.at, e.text);
      return longer && longer !== turn ? after(q, { type: 'turn', turn: longer }) : q;
    }
    default:
      return q;
  }
}

/**
 * Adds `text` at character `at`. What the turn already holds is left alone. When a piece is missing in between, nothing
 * is added: while a turn is written the server sends it whole twice a second.
 */
function grown(turn: Turn, at: number, text: string): Turn {
  if (at > turn.text.length || at + text.length <= turn.text.length) return turn;
  return { ...turn, status: 'writing', text: turn.text.slice(0, at) + text };
}
