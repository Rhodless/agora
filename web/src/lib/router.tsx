'use client';

import { type AnchorHTMLAttributes, type MouseEvent, useMemo, useSyncExternalStore } from 'react';

// Navigation lives in the browser: the server returns the same page for every address.

const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());

function subscribe(f: () => void) {
  if (!subs.size) window.addEventListener('popstate', notify);
  subs.add(f);
  return () => {
    subs.delete(f);
    if (!subs.size) window.removeEventListener('popstate', notify);
  };
}

/**
 * Goes to an address of the app. `replace` leaves no trace in the history. Never call `history.pushState` directly: the
 * screens would not hear about it.
 */
export function navigate(href: string, { replace = false } = {}) {
  if (new URL(href, location.href).href === location.href) return;
  history[replace ? 'replaceState' : 'pushState'](null, '', href);
  notify();
  // A new screen starts at its top. The browser itself finds the place again on the way back.
  scrollTo(0, 0);
}

/** `null` while the page is being built: the address is only known in the browser. */
const useHref = () =>
  useSyncExternalStore(
    subscribe,
    () => location.pathname + location.search,
    () => null,
  );

export const usePath = () => useHref()?.replace(/\?.*/, '') ?? null;

export function useSearchParams(): URLSearchParams {
  const query = useHref()?.split('?')[1] ?? '';
  return useMemo(() => new URLSearchParams(query), [query]);
}

/** A real link: opens in a new tab with a modifier or the middle button, can be copied, works from the keyboard. */
export function Link({ href, onClick, ...p }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(href);
  };
  return <a href={href} onClick={go} {...p} />;
}
