import { useEffect } from 'react';

/**
 * A button often leaves with what it did: a line that is deleted, a window that closes, "Undo". The browser then forgets
 * where the keyboard was and starts again at the top. Here the focus goes to the closest part of the page that is still
 * there and has a `tabIndex`, at worst to the whole screen.
 */
export function useFocusKept() {
  useEffect(() => {
    let around: Element[] = [];
    const remember = (e: FocusEvent) => {
      around = e.composedPath().filter((x) => x instanceof Element);
    };
    const leaves = new MutationObserver(() => {
      if (!around[0] || around[0].isConnected || document.activeElement !== document.body) return;
      const next = around.find((x) => x.isConnected && x.hasAttribute('tabindex')) ?? document.querySelector('main');
      (next as HTMLElement | null)?.focus({ preventScroll: true });
    });
    document.addEventListener('focusin', remember);
    leaves.observe(document.body, { childList: true, subtree: true });
    return () => {
      document.removeEventListener('focusin', remember);
      leaves.disconnect();
    };
  }, []);
}
