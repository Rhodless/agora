import type { z } from 'zod';
import { get, newId, run, tx } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import { touchProblem } from '@/lib/server/store';
import { newSolution, requireProblem, requireSolution, syncDecision } from '../../shared';

export const POST = route<{ id: string }, z.infer<typeof newSolution>>({ body: newSolution }, ({ user, params, body }) => {
  requireProblem(params.id);
  const { title, summary = '', pros = [], cons = [], compromise = '', status = 'proposee' } = body;
  const id = newId();
  const now = Date.now();
  tx(() => {
    const { n } = get<{ n: number }>('SELECT coalesce(max(position), -1) + 1 AS n FROM solutions WHERE problem_id = ?', params.id)!;
    run(
      `INSERT INTO solutions (id, problem_id, title, summary, pros, cons, compromise, status, author_kind, author_id, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'user', ?, ?, ?, ?)`,
      id, params.id, title, summary, JSON.stringify(pros), JSON.stringify(cons), compromise, status, user.id, n, now, now,
    );
    syncDecision(params.id, false, status === 'retenue');
  });
  touchProblem(params.id);
  return requireSolution(id);
});
