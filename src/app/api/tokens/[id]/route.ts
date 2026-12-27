import { run } from '@/lib/server/db';
import { notFound, route } from '@/lib/server/http';

export const DELETE = route<{ id: string }>({}, ({ user, params }) => {
  if (!run('DELETE FROM tokens WHERE id = ? AND user_id = ?', params.id, user.id).changes) throw notFound('Cette connexion');
});
