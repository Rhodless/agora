import type { DebateResult, QuestionState, Stand } from './types';

type TagColor = 'yellow' | 'green' | 'blue' | 'red';

// Classes written in full: Tailwind cannot see names built at run time.
export const TAG_CLASS: Record<TagColor, string> = {
  yellow: 'bg-tag-yellow text-tag-yellow-ink',
  green: 'bg-tag-green text-tag-green-ink',
  blue: 'bg-tag-blue text-tag-blue-ink',
  red: 'bg-tag-red text-tag-red-ink',
};

export const STATE_COLOR = { debating: 'blue', your_turn: 'yellow', decided: 'green' } as const satisfies Record<
  QuestionState,
  TagColor
>;
export const STAND_COLOR = { for: 'green', unsure: 'yellow', against: 'red' } as const satisfies Record<
  Stand,
  TagColor
>;
export const AGREEMENT_COLOR = { agree: 'green', partly: 'yellow', split: 'red' } as const satisfies Record<
  DebateResult['agreement'],
  TagColor
>;
export type { TagColor };
