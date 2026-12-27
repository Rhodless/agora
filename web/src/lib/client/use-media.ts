'use client';

import { useSyncExternalStore } from 'react';

/** True when the media query matches. `server`: the value while prerendering, before the screen is known. */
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
