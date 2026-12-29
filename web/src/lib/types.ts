import type { Locale } from './types.gen';

// The contract is written in Rust (crates/agora-types) and generated here. This file only adds what types cannot carry.
export type * from './types.gen.ts';

/** Each language in its own words. */
export const LOCALES: Record<Locale, string> = { en: 'English', fr: 'Français' };

/** Longest text the server takes, in characters: what is added when going again, a decision, what they know about you. */
export const MAX_TEXT = 8000;

/** Shortest password the server takes, in characters. */
export const MIN_PASSWORD = 10;
