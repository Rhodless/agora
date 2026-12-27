import { z } from 'zod';
import { run } from '@/lib/server/db';
import { HttpError, route } from '@/lib/server/http';
import { touchProblem } from '@/lib/server/store';
import { requireProblem } from '../../shared';

const MAX_BYTES = 2_000_000;
const input = z
  .object({
    body: z.looseObject({ type: z.literal('doc') }, 'Contenu de page invalide.').nullable(),
    bodyText: z.string('Contenu de page invalide.'),
    bodyVersion: z.int('Version de page invalide.'),
  })
  .refine((v) => Buffer.byteLength(JSON.stringify(v)) <= MAX_BYTES, 'Cette page est trop longue : 2 Mo au maximum.');

export const PUT = route<{ id: string }, z.infer<typeof input>>({ body: input }, ({ params: { id }, body: v }) => {
  requireProblem(id);
  // La version est comparée dans l'écriture : deux enregistrements simultanés ne peuvent pas s'écraser.
  const { changes } = run(
    'UPDATE problems SET body = ?, body_text = ?, body_version = body_version + 1 WHERE id = ? AND body_version = ?',
    v.body && JSON.stringify(v.body), v.bodyText, id, v.bodyVersion,
  );
  if (!changes) throw new HttpError(409, 'Quelqu’un d’autre a modifié cette page entre-temps.');
  touchProblem(id);
  return { bodyVersion: v.bodyVersion + 1 };
});
