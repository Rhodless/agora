'use client';

import { useEffect, useRef, useState } from 'react';

/** `useState` gardé dans l'onglet : une saisie en cours survit à un changement de page et à un rechargement. */
export function useKept<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? 'null') ?? initial;
    } catch {
      return initial;
    }
  });
  // Un enregistrement peut finir après le départ de la page : l'effacement ne doit pas dépendre d'un rendu.
  const latest = useRef(value);
  const set = (next: (v: T) => T) => {
    latest.current = next(latest.current);
    setValue(latest.current);
    try {
      if (JSON.stringify(latest.current) === JSON.stringify(initial)) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify(latest.current));
    } catch {
      // Stockage plein ou refusé : la saisie reste à l'écran.
    }
  };
  return [value, set] as const;
}

/** Un formulaire qui se ferme emporte le focus : il revient au bouton qui porte cette ref. */
export function useFocusBack(open: boolean) {
  const button = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  useEffect(() => {
    if (was.current && !open && document.activeElement === document.body) button.current?.focus();
    was.current = open;
  }, [open]);
  return button;
}
