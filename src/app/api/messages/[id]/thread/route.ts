import { notFound, route } from '@/lib/server/http';
import { getThread } from '@/lib/server/store';
import { requireProblem } from '../../../problems/shared';

export const GET = route<{ id: string }>({}, ({ params }) => {
  const thread = getThread(params.id);
  if (!thread || (thread.root.deleted && !thread.replies.length)) throw notFound('Ce fil');
  requireProblem(thread.root.problemId);
  return thread;
});
