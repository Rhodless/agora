import { useState } from 'react';

// What this tab keeps after a reload, and the only place that reads or writes it: what was being typed.
//
//   ask                  the question being written
//   search               the words looked for in the past questions
//   decision:<number>    a decision in one's own words
//   again:<number>       a fact or an objection
//
// Storage can be full, refused or damaged: the app then works without it, and forgets.

function read<T>(key: string, empty: T): T {
  try {
    return JSON.parse(sessionStorage.getItem(`agora:${key}`) ?? 'null') ?? empty;
  } catch {
    return empty;
  }
}

function write(key: string, value: unknown) {
  try {
    sessionStorage.setItem(`agora:${key}`, JSON.stringify(value));
  } catch {
    // It stays on screen, and is not found next time.
  }
}

/** A `useState` that survives a reload of the tab. Set it back to `empty` once the text is sent. */
export function useKept<T>(key: string, empty: T) {
  const [value, setValue] = useState(() => read(key, empty));
  return [value, (next: T) => (setValue(next), write(key, next))] as const;
}
