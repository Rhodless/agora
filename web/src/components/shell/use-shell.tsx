'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useMedia } from '@/lib/client/use-media';
import { usePath } from '@/lib/router';
import { readPrefs, SHELL_KEY, type ShellPrefs } from './prefs';
import { useNewProblem } from './use-new-problem';

interface Shell {
  prefs: ShellPrefs;
  setPrefs: (patch: Partial<ShellPrefs>) => void;
  mobile: boolean;
  /** Drawer open, on a phone. */
  drawer: boolean;
  setDrawer: (o: boolean) => void;
  /** Folded sidebar that floats back when the mouse reaches the left edge. */
  peek: boolean;
  setPeek: (o: boolean) => void;
  /** Opens or closes the sidebar, or the drawer on a phone. */
  toggle: () => void;
}

const Ctx = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(Ctx);
  if (!shell) throw new Error('useShell must be called inside <Frame>.');
  return shell;
}

/** True when a single key must stay text, or when a window is open. */
const isBusy = (el: EventTarget | null) =>
  (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) ||
  !!document.querySelector('[role=dialog],[role=alertdialog],[role=menu]');

export function ShellProvider({ children }: { children: ReactNode }) {
  const [prefs, set] = useState(() => readPrefs(localStorage.getItem(SHELL_KEY)));
  const [drawer, setDrawer] = useState(false);
  const [peek, setPeek] = useState(false);
  const mobile = useMedia('(max-width: 767px)');
  const path = usePath();
  const { create } = useNewProblem();

  const setPrefs = useCallback((patch: Partial<ShellPrefs>) => set((p) => ({ ...p, ...patch })), []);
  useEffect(() => localStorage.setItem(SHELL_KEY, JSON.stringify(prefs)), [prefs]);

  const toggle = useCallback(() => {
    if (mobile) return setDrawer((o) => !o);
    setPeek(false);
    set((p) => ({ ...p, open: !p.open }));
  }, [mobile]);

  useEffect(() => setDrawer(false), [path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      // On many keyboards "\" is not a direct key: its physical place counts too.
      if ((e.metaKey || e.ctrlKey) && (e.key === '\\' || e.code === 'Backslash')) {
        e.preventDefault();
        toggle();
      } else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !isBusy(e.target)) {
        e.preventDefault();
        create();
      } else if (e.key === 'Escape') {
        setDrawer(false);
        setPeek(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const value = useMemo(() => ({ prefs, setPrefs, mobile, drawer, setDrawer, peek, setPeek, toggle }), [prefs, setPrefs, mobile, drawer, peek, toggle]);
  return <Ctx value={value}>{children}</Ctx>;
}
