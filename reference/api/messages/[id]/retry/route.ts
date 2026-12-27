import { retryMessage } from '@/lib/server/engine/index';
import { route } from '@/lib/server/http';

export const POST = route<{ id: string }>({}, ({ params, user }) => retryMessage(params.id, user.id));
