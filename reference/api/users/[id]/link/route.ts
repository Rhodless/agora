import { createInvite } from '@/lib/server/auth';
import { HttpError, route } from '@/lib/server/http';
import { targetUser } from '../../target';

export const POST = route<{ id: string }>({ admin: true }, ({ params, user }) => {
  const target = targetUser(params.id, user);
  if (target.status === 'disabled') throw new HttpError(409, 'Ce compte est désactivé. Réactivez-le avant de créer un lien.');
  return { link: createInvite(target.id) };
});
