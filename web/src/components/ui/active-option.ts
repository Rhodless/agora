import { useEffect } from 'react';

/** Keeps the active row of a list in view, by its id. */
export const useShown = (option: string) =>
  // `void`: recent Chromium returns a promise from scrollIntoView, which React would take for a cleanup function.
  useEffect(() => void document.getElementById(option)?.scrollIntoView({ block: 'nearest' }), [option]);

/**
 * The same for a list opened from a text that keeps the focus: screen readers are told, on `dom`, which row is active.
 */
export function useActiveOption(dom: HTMLElement | undefined, list: string, option: string | null) {
  useEffect(() => {
    if (!dom || !option) return;
    dom.setAttribute('aria-controls', list);
    dom.setAttribute('aria-activedescendant', option);
    return () => {
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-activedescendant');
    };
  }, [dom, list, option]);
  useShown(option ?? '');
}
