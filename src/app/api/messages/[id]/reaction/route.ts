import { z } from 'zod';
import { get, run } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import { emitMessage, getMessage } from '@/lib/server/store';
import { requireMessage } from '../../../problems/shared';

// Un seul emoji : pictogramme (variante, teinte, séquence liée par U+200D, drapeau à étiquettes) ou drapeau de pays.
const ONE = String.raw`\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?`;
const EMOJI = new RegExp(String.raw`^(?:${ONE}(?:\u200D${ONE})*[\u{E0020}-\u{E007F}]*|\p{Regional_Indicator}{2})$`, 'u');
const input = z.object({ emoji: z.string('Emoji invalide.').max(32, 'Emoji invalide.').regex(EMOJI, 'Emoji invalide.') });

export const PUT = route<{ id: string }, z.infer<typeof input>>({ body: input }, ({ user, params: { id }, body: { emoji } }) => {
  requireMessage(id);
  if (get('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', id, user.id, emoji)) {
    run('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?', id, user.id, emoji);
  } else {
    run('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)', id, user.id, emoji, Date.now());
  }
  emitMessage(id);
  return getMessage(id);
});
