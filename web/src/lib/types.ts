import type { Locale } from './types.gen';

// The contract is written in Rust (crates/agora-types) and generated here. This file only adds what types cannot carry.
export type * from './types.gen.ts';

/** Each language in its own words. */
export const LOCALES: Record<Locale, string> = { en: 'English', fr: 'Français' };

/** Longest texts the server takes, in characters. `text`: what is added when going again, or a decision. */
export const MAX = { title: 300, context: 24_000, text: 8000, about: 8000 };
