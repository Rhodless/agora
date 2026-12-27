import type { Locale, Priority, ProblemStatus, SolutionStatus, VoteValue } from './types.gen';

// The contract is written in Rust (crates/agora-types) and generated here. This file only adds what types cannot carry.
export type * from './types.gen.ts';

/** Mention id that summons every available agent: `<@agents>`. */
export const ALL_AGENTS = 'agents';
export const MIN_PASSWORD = 10;
export const MAX_ROUNDS = 6;
/** Messages in one page of a conversation. */
export const MESSAGE_PAGE = 60;

export const PROBLEM_STATUSES = [
  'open',
  'debating',
  'to_decide',
  'decided',
  'dropped',
] as const satisfies ProblemStatus[];
export const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const satisfies Priority[];
export const SOLUTION_STATUSES = ['proposed', 'compromise', 'chosen', 'rejected'] as const satisfies SolutionStatus[];
export const VOTE_VALUES = ['approve', 'reserve', 'reject'] as const satisfies VoteValue[];

/** Each language in its own words. */
export const LOCALES: Record<Locale, string> = {
  en: 'English',
  fr: 'Français',
  es: 'Español',
  de: 'Deutsch',
  it: 'Italiano',
  pt: 'Português',
  ja: '日本語',
  zh: '简体中文',
};
