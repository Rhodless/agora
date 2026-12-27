import { catalog } from '@/lib/server/engine/models';
import { route } from '@/lib/server/http';

export const GET = route({}, () => catalog());
