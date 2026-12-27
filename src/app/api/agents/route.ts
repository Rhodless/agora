import { route } from '@/lib/server/http';
import { listAgents } from '@/lib/server/store';

export const GET = route({}, () => listAgents());
