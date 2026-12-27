import { z } from 'zod';
import { emit } from '@/lib/server/bus';
import { run } from '@/lib/server/db';
import { choose, modelsOf } from '@/lib/server/engine/models';
import { HttpError, notFound, route } from '@/lib/server/http';
import { listAgents } from '@/lib/server/store';
import { AGENT_IDS, MODEL_ID } from '@/lib/types';

const body = z.object({
  enabled: z.boolean('Indiquez si l’agent est actif.').optional(),
  model: z
    .string('Indiquez un nom de modèle.')
    .trim()
    .regex(MODEL_ID, 'Ce nom de modèle n’est pas valide : lettres, chiffres et . _ : / - seulement.')
    .optional(),
  effort: z.string('Cet effort n’existe pas.').optional(),
  timeoutS: z
    .int('Indiquez un délai en secondes.')
    .min(30, 'Le délai doit être d’au moins 30 secondes.')
    .max(1800, 'Le délai ne peut pas dépasser 1800 secondes.')
    .optional(),
  instructions: z.string('Indiquez une consigne.').max(4000, 'La consigne ne peut pas dépasser 4000 caractères.').optional(),
});

export const PATCH = route<{ id: string }, z.infer<typeof body>>({ admin: true, body }, async ({ params, body }) => {
  const id = AGENT_IDS.find((a) => a === params.id);
  if (!id) throw notFound('Cet agent');
  // Attendu avant toute lecture : rien ne doit s'intercaler entre lire l'agent et l'écrire.
  const models = body.model === undefined && body.effort === undefined ? null : await modelsOf(id);
  const agents = listAgents();
  const agent = agents.find((a) => a.id === id)!;
  if (body.enabled === false && !agents.some((a) => a.enabled && a.id !== agent.id))
    throw new HttpError(409, 'Gardez au moins un agent actif. Activez-en un autre avant de désactiver celui-ci.');
  const next = { ...agent, ...body, ...(models && choose(agent, body, models)) };
  // La dernière vérification parlait d'un autre réglage : elle ne vaut plus.
  const same = next.model === agent.model && next.effort === agent.effort;
  run(
    `UPDATE agents SET enabled = ?, model = ?, effort = ?, timeout_s = ?, instructions = ?
     ${same ? '' : ', last_check_at = NULL, last_check_ok = NULL, last_check_error = NULL'} WHERE id = ?`,
    next.enabled ? 1 : 0,
    next.model,
    next.effort,
    next.timeoutS,
    next.instructions,
    agent.id,
  );
  emit({ type: 'agents' });
  return listAgents().find((a) => a.id === agent.id);
});
