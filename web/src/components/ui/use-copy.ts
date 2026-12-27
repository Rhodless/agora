import { useEffect, useState } from 'react';
import { common } from '@/lib/i18n';
import { toast } from './toast';

/** `copied` stays true long enough to be read. The text must be on screen: when the browser refuses, it is copied by hand. */
export function useCopy() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async (text: string) => {
    try {
      // It does not exist at all on a page that is neither https nor localhost.
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      toast(common('copyFailed'));
    }
  };
  return { copied, copy };
}
