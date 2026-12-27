'use client';

import {
  type AnchorHTMLAttributes,
  type MouseEvent,
  type Ref,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';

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

const places = new Map<string, { top: number; left: number }>();
/** What a person does to scroll by themselves. */
const TAKES = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
/**
 * Ref of a box that scrolls. A new page starts at its top; a step back or forward finds it where it was left.
 * `key` names what the box shows. Give `null` until its content is there: an empty box cannot scroll.
 */
export function useKeptScroll<E extends HTMLElement>(key: string | null): Ref<E> {
  const box = useRef<E>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !key) return;
    const place = (stepped && places.get(key)) || { top: 0, left: 0 };
    el.scrollTo(place);
    // The text of a page is drawn just after its frame: the place is held until then, or until the person scrolls.
    let frame = 0;
    const until = performance.now() + 500;
    const hold = () => {
      if (el.scrollTop !== place.top) el.scrollTo(place);
      if (performance.now() < until) frame = requestAnimationFrame(hold);
      else release();
    };
    const release = () => {
      cancelAnimationFrame(frame);
      el.style.overflowAnchor = '';
      TAKES.forEach((e) => window.removeEventListener(e, release, true));
    };
    if (place.top) {
      el.style.overflowAnchor = 'none';
      TAKES.forEach((e) => window.addEventListener(e, release, { capture: true, passive: true }));
      hold();
    }
    const keep = () => void places.set(key, { top: el.scrollTop, left: el.scrollLeft });
    el.addEventListener('scroll', keep, { passive: true });
    return () => {
      release();
      el.removeEventListener('scroll', keep);
    };
  }, [key]);
  return box;
}

/**
 * Goes to an address of the app. `replace` leaves no trace in the history. `state` is kept in `history.state` for this
 * step.
 * Never call `history.pushState` directly: the views would not hear about it.
 */
export function navigate(
  href: string,
  { replace = false, state = null }: { replace?: boolean; state?: Record<string, unknown> | null } = {},
) {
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
export const showAnchor = () =>
  void (
    location.hash &&
    setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: 'center' }), 60)
  );

/** `null` while the page is being prerendered: the address is only known in the browser. */
const useHref = () =>
  useSyncExternalStore(
    subscribe,
    () => location.pathname + location.search,
    () => null,
  );

export function usePath(): string | null {
  const href = useHref();
  if (href === null) return null;
  // A link built from a public address that ends with a slash gives two of them.
  return href
    .replace(/\?.*/, '')
    .replace(/^\/+/, '/')
    .replace(/(.)\/$/, '$1');
}

export function useSearchParams(): URLSearchParams {
  const query = useHref()?.split('?')[1] ?? '';
  return useMemo(() => new URLSearchParams(query), [query]);
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  replace?: boolean;
  ref?: Ref<HTMLAnchorElement>;
};

/** A real link: opens in a new tab with a modifier or the middle button, can be copied, works from the keyboard. */
export function Link({ href, replace, onClick, target, ...p }: LinkProps) {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(e);
    if (
      e.defaultPrevented ||
      e.button ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey ||
      (target && target !== '_self')
    )
      return;
    e.preventDefault();
    navigate(href, { replace });
  };
  return <a href={href} target={target} onClick={go} {...p} />;
}
