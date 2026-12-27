import type { Priority, ProblemStatus, SolutionStatus, VoteValue } from './types';

export const TAG_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

// Classes written in full: Tailwind cannot see names built at run time.
export const TAG_CLASS: Record<TagColor, string> = {
  gray: 'bg-tag-gray text-tag-gray-ink',
  brown: 'bg-tag-brown text-tag-brown-ink',
  orange: 'bg-tag-orange text-tag-orange-ink',
  yellow: 'bg-tag-yellow text-tag-yellow-ink',
  green: 'bg-tag-green text-tag-green-ink',
  blue: 'bg-tag-blue text-tag-blue-ink',
  purple: 'bg-tag-purple text-tag-purple-ink',
  pink: 'bg-tag-pink text-tag-pink-ink',
  red: 'bg-tag-red text-tag-red-ink',
};

// Words are in messages/<locale>/common.json (`status.*`, `priority.*`, `solution.*`, `vote.*`): see useLabels in
// i18n.tsx.
export const STATUS_COLOR: Record<ProblemStatus, TagColor> = {
  open: 'gray',
  debating: 'blue',
  to_decide: 'yellow',
  decided: 'green',
  dropped: 'brown',
};
export const PRIORITY_COLOR: Record<Priority, TagColor> = {
  urgent: 'red',
  high: 'orange',
  medium: 'yellow',
  low: 'gray',
};
export const SOLUTION_COLOR: Record<SolutionStatus, TagColor> = {
  proposed: 'gray',
  compromise: 'yellow',
  chosen: 'green',
  rejected: 'red',
};
export const VOTE_COLOR: Record<VoteValue, TagColor> = { approve: 'green', reserve: 'yellow', reject: 'red' };

/** Stable color of a free tag, derived from its text. */
export function tagColor(tag: string): TagColor {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length]!;
}
