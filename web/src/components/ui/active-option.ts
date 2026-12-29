import { useEffect } from 'react';

/**
 * For a list opened from a text that keeps the focus: the active row stays in view, and screen readers are told, on
 * `dom`, which one it is.
 */
export function useActiveOption(dom: HTMLElement | undefined, list: string, option: string | null) {
  useEffect(() => {
    if (!dom || !option) return;
    document.getElementById(option)?.scrollIntoView({ block: 'nearest' });
    dom.setAttribute('aria-controls', list);
    dom.setAttribute('aria-activedescendant', option);
    return () => {
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-activedescendant');
    };
  }, [dom, list, option]);
}
