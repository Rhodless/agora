'use client';

import { useEffect, useRef, useState } from 'react';
import { session } from '@/lib/storage';

/** `useState` kept in the tab: text being typed survives a change of page and a reload. */
export function useDraft<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => session.read(key, initial));
  // A save can finish after the page is gone: clearing the draft must not depend on a render.
  const latest = useRef(value);
  const set = (next: (v: T) => T) => {
    latest.current = next(latest.current);
    setValue(latest.current);
    session.write(key, JSON.stringify(latest.current) === JSON.stringify(initial) ? null : latest.current);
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
