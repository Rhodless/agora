import { z } from 'zod';
import { run } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import { requireProblem } from '../../shared';

const input = z.object({ on: z.boolean('Valeur attendue : vrai ou faux.') });

export const PUT = route<{ id: string }, z.infer<typeof input>>({ body: input }, ({ user, params: { id }, body }) => {
  requireProblem(id);
  if (body.on) run('INSERT INTO favorites (user_id, problem_id) VALUES (?, ?) ON CONFLICT DO NOTHING', user.id, id);
  else run('DELETE FROM favorites WHERE user_id = ? AND problem_id = ?', user.id, id);
});
