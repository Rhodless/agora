import { checkAgent } from '@/lib/server/engine/index';
import { notFound, route } from '@/lib/server/http';
import { AGENT_IDS } from '@/lib/types';

export const POST = route<{ id: string }>({ admin: true }, ({ params }) => {
  const id = AGENT_IDS.find((a) => a === params.id);
  if (!id) throw notFound('Cet agent');
  return checkAgent(id);
});
