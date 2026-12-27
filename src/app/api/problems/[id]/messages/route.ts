import { z } from 'zod';
import { dispatch } from '@/lib/server/engine';
import { HttpError, route } from '@/lib/server/http';
import { getMessage, insertMessage, listMessages, notifyForMessage } from '@/lib/server/store';
import { markRead, messageText, requireProblem } from '../../shared';

type P = { id: string };

export const GET = route<P>({}, ({ req, params: { id } }) => {
  requireProblem(id);
  return listMessages(id, Number(new URL(req.url).searchParams.get('before')) || undefined);
});

const input = z.object({ text: messageText, threadId: z.string('Fil invalide.').nullish() });

export const POST = route<P, z.infer<typeof input>>({ body: input }, ({ user, params: { id }, body: { text, threadId } }) => {
  requireProblem(id);
  if (threadId) {
    const root = getMessage(threadId);
    if (!root || root.threadId || root.deleted || root.problemId !== id) throw new HttpError(404, 'Ce fil n’existe pas ou a été supprimé.');
  }
  const message = insertMessage({ problemId: id, threadId, authorKind: 'user', authorId: user.id, text });
  notifyForMessage(message);
  markRead(user.id, id, message.createdAt);
  dispatch(message);
  return message;
});
