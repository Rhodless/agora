import { z } from 'zod';
import { emit } from '@/lib/server/bus';
import { run } from '@/lib/server/db';
import { HttpError, notFound, route } from '@/lib/server/http';
import { listAgents } from '@/lib/server/store';

const body = z.object({
  enabled: z.boolean('Indiquez si l’agent est actif.').optional(),
  // Le modèle devient un argument de CLI : jamais de tiret en tête, il serait lu comme une option.
  model: z
    .string('Indiquez un nom de modèle.')
    .trim()
    .regex(/^(?!-)[A-Za-z0-9._:/-]{0,80}$/, 'Ce nom de modèle n’est pas valide : lettres, chiffres et . _ : / - seulement.')
    .optional(),
  effort: z.string('Cet effort n’existe pas.').optional(),
  timeoutS: z
    .int('Indiquez un délai en secondes.')
    .min(30, 'Le délai doit être d’au moins 30 secondes.')
    .max(1800, 'Le délai ne peut pas dépasser 1800 secondes.')
    .optional(),
  instructions: z.string('Indiquez une consigne.').max(4000, 'La consigne ne peut pas dépasser 4000 caractères.').optional(),
});

export const PATCH = route<{ id: string }, z.infer<typeof body>>({ admin: true, body }, ({ params, body }) => {
  const agents = listAgents();
  const agent = agents.find((a) => a.id === params.id);
  if (!agent) throw notFound('Cet agent');
  if (body.effort && !agent.efforts.includes(body.effort)) throw new HttpError(400, `${agent.name} n’accepte pas cet effort.`);
  if (body.enabled === false && !agents.some((a) => a.enabled && a.id !== agent.id))
    throw new HttpError(409, 'Gardez au moins un agent actif. Activez-en un autre avant de désactiver celui-ci.');
  const next = { ...agent, ...body };
  run(
    'UPDATE agents SET enabled = ?, model = ?, effort = ?, timeout_s = ?, instructions = ? WHERE id = ?',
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
