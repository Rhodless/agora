import { type RefObject, useEffect, useRef } from 'react';
import { focusLost } from '@/components/ui/overlay';

/** What held the focus is gone, or about to be: once the page is drawn again, `[data-<mark>]` inside `box` takes it. */
export const refocus = (box: RefObject<HTMLElement | null>, mark: 'menu' | 'add') =>
  setTimeout(
    () => focusLost() && box.current?.querySelector<HTMLElement>(`[data-${mark}]`)?.focus({ preventScroll: true }),
    50,
  );

/**
 * When a row leaves with the focus, its neighbour takes it, or the button that adds one after the last. Goes on what
 * holds the rows.
 */
export function useRowFocus(ids: string[]) {
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(ids);
  useEffect(() => {
    const gone = last.current.findIndex((id) => !ids.includes(id));
    last.current = ids;
    if (gone < 0) return;
    const menus = box.current?.querySelectorAll<HTMLElement>('[data-menu]');
    const next = menus?.[Math.min(gone, menus.length - 1)] ?? box.current?.querySelector<HTMLElement>('[data-add]');
    // At once: a dialog that leaves with its row would give the focus to the whole page.
    if (focusLost()) next?.focus({ preventScroll: true });
  }, [ids]);
  return box;
}
