import { toast } from '@/components/ui/toast';
import { common } from '@/lib/i18n';

/** Address of a message: opens the conversation, and the thread if there is one. */
export function messageHref(problemId: string, messageId: string | null, threadId: string | null) {
  const q = new URLSearchParams();
  if (threadId) q.set('thread', threadId);
  if (messageId) q.set('message', messageId);
  return `/p/${problemId}${q.size ? `?${q}` : ''}`;
}

/** Over plain http on a local network `navigator.clipboard` does not exist: falls back to a selection. */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard)
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => false,
    );
  const el = document.createElement('textarea');
  el.value = text;
  el.style.cssText = 'position:fixed;opacity:0';
  document.body.append(el);
  el.select();
  const ok = document.execCommand('copy');
  el.remove();
  return ok;
}

/** Copies and says so: the same sentence everywhere, whether it worked or was refused. */
export const copyAndSay = async (text: string, done = common('linkCopied')) =>
  (await copyText(text)) ? toast.ok(done) : toast.error(common('copyBlocked'));
