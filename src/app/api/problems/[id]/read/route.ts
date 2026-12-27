import { route } from '@/lib/server/http';
import { markRead, requireProblem } from '../../shared';

export const PUT = route<{ id: string }>({}, ({ user, params: { id } }) => {
  requireProblem(id);
  markRead(user.id, id);
});
