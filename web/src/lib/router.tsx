'use client';

import { type AnchorHTMLAttributes, type MouseEvent, type Ref, useMemo, useSyncExternalStore } from 'react';

// Navigation lives in the browser: the server returns the same page for every address.

const subs = new Set<() => void>();
const notify = () => subs.forEach((f) => f());
let stepped = false;
const onPop = () => {
  stepped = true;
  notify();
};
let guard: () => boolean = () => true;

/** Lets the live connection refuse to navigate while the server is down. */
export const setGuard = (f: () => boolean) => void (guard = f);

function subscribe(f: () => void) {
  if (!subs.size) window.addEventListener('popstate', onPop);
  subs.add(f);
  return () => {
    subs.delete(f);
    if (!subs.size) window.removeEventListener('popstate', onPop);
  };
}

/** How the current address was reached: only a step back or forward finds the page where it was left. */
export const cameByHistory = () => stepped;

/**
 * Goes to an address of the app. `replace` leaves no trace in the history. `state` is kept in `history.state` for this step.
 * Never call `history.pushState` directly: the views would not hear about it.
 */
export function navigate(href: string, { replace = false, state = null }: { replace?: boolean; state?: Record<string, unknown> | null } = {}) {
  const to = new URL(href, location.href);
  // Moving inside a page asks nothing of the server.
  if (to.pathname !== location.pathname && !guard()) return;
  if (!state && to.href === location.href) return showAnchor();
  stepped = false;
  history[replace ? 'replaceState' : 'pushState'](state, '', href);
  notify();
  showAnchor();
}

/** The browser only scrolls to an anchor for a plain link. Left time for the page to draw. */
const showAnchor = () =>
  void (location.hash && setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'center' }), 60));

/** `null` while the page is being prerendered: the address is only known in the browser. */
const useHref = () => useSyncExternalStore(subscribe, () => location.pathname + location.search, () => null);

export function usePath(): string | null {
  const href = useHref();
  return href && href.split('?')[0].replace(/(.)\/$/, '$1');
}

export function useSearch(): URLSearchParams {
  const query = useHref()?.split('?')[1] ?? '';
  return useMemo(() => new URLSearchParams(query), [query]);
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; replace?: boolean; ref?: Ref<HTMLAnchorElement> };

/** A real link: opens in a new tab with a modifier or the middle button, can be copied, works from the keyboard. */
export function Link({ href, replace, onClick, target, ...p }: LinkProps) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (target && target !== '_self')) return;
    e.preventDefault();
    navigate(href, { replace });
  };
  return <a href={href} target={target} onClick={go} {...p} />;
}
