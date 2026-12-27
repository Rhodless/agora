'use client';

import { useSyncExternalStore } from 'react';

/** Vrai quand la requête média correspond. `server` : la valeur du premier rendu, avant de connaître l'écran. */
export const useMedia = (query: string, server = false) =>
  useSyncExternalStore(
    (f) => {
      const m = matchMedia(query);
      m.addEventListener('change', f);
      return () => m.removeEventListener('change', f);
    },
    () => matchMedia(query).matches,
    () => server,
  );
