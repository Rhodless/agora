import type { Debate, Move, Turn } from '@/lib/types';

/**
 * What the table shows in the column of a model, for one kind of round: what it said itself, except that an objection is
 * in the column of the one who receives it. Without a target, or cut short by a failure, it is also in its author's.
 */
export const column = (turns: Turn[], kind: Move, agentId: string) =>
  turns.filter(
    (t) =>
      t.kind === kind && (t.agentId === agentId ? !t.against || t.status === 'error' : t.against?.agentId === agentId),
  );

/** One model was asked, and it answered: there is no debate, and no result. */
export const alone = (d: Debate) => d.turns.find((t) => t.kind === 'answer' && t.status === 'done');

/** The debate the page is about: the last one with a result, else the last answer, else what was said before it ended. */
export const shown = (debates: Debate[]) =>
  debates.findLast((d) => d.result) ?? debates.findLast(alone) ?? debates.at(-1);
