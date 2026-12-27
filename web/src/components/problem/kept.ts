'use client';

import { useEffect, useRef, useState } from 'react';

/** `useState` kept in the tab: text being typed survives a change of page and a reload. */
export function useKept<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? initial;
    } catch {
      return initial;
    }
  });
  // A save can finish after the page is gone: clearing the draft must not depend on a render.
  const latest = useRef(value);
  const set = (next: (v: T) => T) => {
    latest.current = next(latest.current);
    setValue(latest.current);
    try {
      if (JSON.stringify(latest.current) === JSON.stringify(initial)) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(latest.current));
    } catch {
      // Storage full or refused: the text stays on screen.
    }
  };
  return [value, set] as const;
}

/** A form that closes takes the focus with it: the focus goes back to the button holding this ref. */
export function useFocusBack(open: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && document.activeElement === document.body) button.current?.focus();
    was.current = open;
  }, [open]);
  return button;
}
