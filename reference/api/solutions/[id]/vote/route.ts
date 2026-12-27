import { z } from 'zod';
import { run } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import { touchProblem } from '@/lib/server/store';
import { VOTE_VALUES } from '@/lib/types';
import { requireSolution } from '../../../problems/shared';

const input = z.object({
  value: z.enum(VOTE_VALUES, 'Vote inconnu.').nullable(),
  comment: z.string('Commentaire invalide.').trim().max(1000, 'Un commentaire fait 1 000 caractères au maximum.').optional(),
});

export const PUT = route<{ id: string }, z.infer<typeof input>>({ body: input }, ({ user, params: { id }, body: { value, comment } }) => {
  const { problemId, votes } = requireSolution(id);
  if (value === null) {
    run(`DELETE FROM votes WHERE solution_id = ? AND voter_kind = 'user' AND voter_id = ?`, id, user.id);
  } else {
    const mine = votes.find((v) => v.voterKind === 'user' && v.voterId === user.id);
    // Le commentaire justifie un vote précis : il ne suit pas un changement d'avis.
    const kept = mine?.value === value ? mine.comment : '';
    run(
      `INSERT INTO votes (solution_id, voter_kind, voter_id, value, comment, created_at) VALUES (?, 'user', ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET value = excluded.value, comment = excluded.comment, created_at = excluded.created_at`,
      id, user.id, value, comment ?? kept, Date.now(),
    );
  }
  touchProblem(problemId);
});
