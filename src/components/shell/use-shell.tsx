'use client';

import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { SHELL_COOKIE, type ShellPrefs } from './prefs';
import { useNewProblem } from './use-new-problem';

interface Shell {
  prefs: ShellPrefs;
  setPrefs: (patch: Partial<ShellPrefs>) => void;
  mobile: boolean;
  /** Tiroir ouvert, sur mobile. */
  drawer: boolean;
  setDrawer: (o: boolean) => void;
  /** Barre repliée qui réapparaît en flottant au survol du bord gauche. */
  peek: boolean;
  setPeek: (o: boolean) => void;
  /** Ouvre ou ferme la barre, ou le tiroir sur mobile. */
  toggle: () => void;
}

const Ctx = createContext<Shell | null>(null);

export function useShell(): Shell {
  const shell = useContext(Ctx);
  if (!shell) throw new Error('useShell doit être appelé dans (app)/layout.');
  return shell;
}

const MOBILE = '(max-width: 767px)';
const useMobile = () =>
  useSyncExternalStore(
    (f) => {
      const m = matchMedia(MOBILE);
      m.addEventListener('change', f);
      return () => m.removeEventListener('change', f);
    },
    () => matchMedia(MOBILE).matches,
    () => false,
  );

/** Vrai quand une touche seule doit rester du texte, ou qu'une fenêtre est ouverte. */
const isBusy = (el: EventTarget | null) =>
  (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) ||
  !!document.querySelector('[role=dialog],[role=alertdialog],[role=menu]');

export function ShellProvider({ initial, children }: { initial: ShellPrefs; children: ReactNode }) {
  const [prefs, set] = useState(initial);
  const [drawer, setDrawer] = useState(false);
  const [peek, setPeek] = useState(false);
  const mobile = useMobile();
  const pathname = usePathname();
  const { create } = useNewProblem();

  const setPrefs = useCallback((patch: Partial<ShellPrefs>) => set((p) => ({ ...p, ...patch })), []);
  useEffect(() => {
    document.cookie = `${SHELL_COOKIE}=${encodeURIComponent(JSON.stringify(prefs))}; path=/; max-age=31536000; samesite=lax`;
  }, [prefs]);

  const toggle = useCallback(() => {
    if (mobile) return setDrawer((o) => !o);
    setPeek(false);
    set((p) => ({ ...p, open: !p.open }));
  }, [mobile]);

  useEffect(() => setDrawer(false), [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat) return;
      // Sur un clavier français, « \ » n'est pas une touche directe : on accepte aussi sa position physique.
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
