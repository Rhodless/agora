import { z } from 'zod';
import { emit } from '@/lib/server/bus';
import { route } from '@/lib/server/http';

const id = z.string('Conversation inconnue.').max(40, 'Conversation inconnue.');
const body = z.object({ problemId: id, threadId: id.nullable() });

export const POST = route({ body }, ({ user, body }) => emit({ type: 'typing', ...body, userId: user.id }));
