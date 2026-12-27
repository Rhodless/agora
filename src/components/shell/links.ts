import { toast } from '@/components/ui/toast';

/** Adresse d'un message : ouvre la conversation, et le fil s'il y en a un. */
export function messageHref(problemId: string, messageId: string | null, threadId: string | null) {
  const q = new URLSearchParams();
  if (threadId) q.set('fil', threadId);
  if (messageId) q.set('message', messageId);
  return `/p/${problemId}${q.size ? `?${q}` : ''}`;
}

/** L'app est servie en http sur le réseau local, où `navigator.clipboard` n'existe pas : repli sur une sélection. */
export async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text).then(() => true, () => false);
  const el = document.createElement('textarea');
  el.value = text;
  el.style.cssText = 'position:fixed;opacity:0';
  document.body.append(el);
  el.select();
  const ok = document.execCommand('copy');
  el.remove();
  return ok;
}

/** Copie et le dit : même phrase partout, en cas de réussite comme de refus. */
export const copyAndSay = async (text: string, done = 'Lien copié') =>
  (await copyText(text)) ? toast.ok(done) : toast.error('La copie a échoué. Votre navigateur la bloque.');
