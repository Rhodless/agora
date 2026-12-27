import { type RefObject, useEffect, useRef, useState } from 'react';
import { common } from '@/lib/i18n';
import { toast } from './toast';

/**
 * Copies the text on screen: a field or an element. Over plain http on a local network `navigator.clipboard` does not
 * exist: the text itself is selected then, because a hidden field would take the focus out of a dialog. When the
 * browser refuses, it stays selected, to be copied by hand. `copied` lasts long enough to be read.
 */
export function useCopy(ref: RefObject<HTMLElement | null>) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async (): Promise<boolean> => {
    const el = ref.current;
    if (!el) return false;
    const field = el instanceof HTMLInputElement ? el : null;
    const select = () => (field ? field.select() : getSelection()?.selectAllChildren(el));
    let ok: boolean;
    if (navigator.clipboard)
      ok = await navigator.clipboard.writeText(field?.value ?? el.textContent ?? '').then(
        () => true,
        () => false,
      );
    else {
      select();
      ok = document.execCommand('copy');
      if (ok) getSelection()?.removeAllRanges();
    }
    clearTimeout(timer.current);
    setCopied(ok);
    if (ok) timer.current = setTimeout(() => setCopied(false), 2000);
    else {
      select();
      toast.error(common('copyFailed'));
    }
    return ok;
  };
  return { copied, copy };
}
