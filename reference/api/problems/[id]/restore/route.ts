import { get, run } from '@/lib/server/db';
import { HttpError, notFound, route } from '@/lib/server/http';
import { touchProblem } from '@/lib/server/store';

/** Annule un archivage : la page revient dans les listes, avec ses solutions et sa conversation. */
export const POST = route<{ id: string }>({}, ({ user, params: { id } }) => {
  const row = get<{ created_by: string }>('SELECT created_by FROM problems WHERE id = ?', id);
  if (!row) throw notFound('Ce problème');
  if (row.created_by !== user.id && user.role !== 'admin') throw new HttpError(403, 'Seuls l’auteur du problème et un administrateur peuvent le restaurer.');
  run('UPDATE problems SET archived_at = NULL WHERE id = ?', id);
  touchProblem(id);
});
