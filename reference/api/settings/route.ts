import { z } from 'zod';
import { emit } from '@/lib/server/bus';
import { run, tx } from '@/lib/server/db';
import { route } from '@/lib/server/http';
import { getSettings } from '@/lib/server/store';
import { AGENT_IDS } from '@/lib/types';

const body = z.object({
  debateRounds: z.int('Indiquez un nombre de tours.').min(1, 'Un débat compte au moins 1 tour.').max(6, 'Un débat compte 6 tours au maximum.').optional(),
  synthesizer: z.enum(AGENT_IDS, 'Cet agent n’existe pas.').optional(),
  context: z.string('Indiquez un contexte.').max(8000, 'Le contexte ne peut pas dépasser 8000 caractères.').optional(),
});

export const GET = route({}, () => getSettings());

export const PATCH = route({ admin: true, body }, ({ body }) => {
  tx(() => {
    for (const [key, value] of Object.entries(body)) if (value !== undefined) run('UPDATE settings SET value = ? WHERE key = ?', String(value), key);
  });
  emit({ type: 'agents' });
  return getSettings();
});
