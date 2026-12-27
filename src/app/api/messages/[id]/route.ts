import { z } from 'zod';
import { emit } from '@/lib/server/bus';
import { all, run } from '@/lib/server/db';
import { stopMessage } from '@/lib/server/engine';
import { HttpError, route } from '@/lib/server/http';
import { emitMessage, getMessage } from '@/lib/server/store';
import { announceMessage, messageText, requireMessage } from '../../problems/shared';

type P = { id: string };
const input = z.object({ text: messageText });

export const PATCH = route<P, z.infer<typeof input>>({ body: input }, ({ user, params: { id }, body: { text } }) => {
  const message = requireMessage(id);
  if (message.authorKind !== 'user' || message.authorId !== user.id || message.kind !== 'text') {
    throw new HttpError(403, 'Vous ne pouvez modifier que vos propres messages.');
  }
  if (text === message.text) return message;
  run('UPDATE messages SET text = ?, edited_at = ? WHERE id = ?', text, Date.now(), id);
  emitMessage(id);
  return getMessage(id);
});

export const DELETE = route<P>({}, ({ user, params: { id } }) => {
  const message = requireMessage(id);
  if (message.authorKind === 'user' && message.authorId !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'Seuls l’auteur du message et un administrateur peuvent le supprimer.');
  }
  const debating = message.debate?.status === 'running' || message.debate?.status === 'synthesizing';
  if (debating || message.status === 'pending' || message.status === 'streaming') stopMessage(id);
  run('UPDATE messages SET deleted_at = ? WHERE id = ?', Date.now(), id);

  // L'aperçu d'une notification montrerait encore le texte supprimé.
  const notified = all<{ user_id: string }>('SELECT DISTINCT user_id FROM notifications WHERE message_id = ?', id);
  run('DELETE FROM notifications WHERE message_id = ?', id);
  for (const n of notified) emit({ type: 'notification', userId: n.user_id });

  announceMessage(id);
  if (message.threadId) announceMessage(message.threadId);
  emit({ type: 'problems' });
});
