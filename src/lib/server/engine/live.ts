import type { Agent, Message } from '../../types.ts';
import { emit } from '../bus.ts';
import { get } from '../db.ts';
import { HttpError } from '../http.ts';
import { nameOf, patchMessage } from '../store.ts';
import type { Ask } from './prompts.ts';
import { AgentError, runAgent, Stopped } from './run.ts';

// Réponses et débats en cours, par id de message. Sur globalThis : Next duplique les modules par route.
const g = globalThis as unknown as { __agoraRuns?: Map<string, AbortController> };
export const runs = (g.__agoraRuns ??= new Map());

interface Request {
  userId: string;
  agents: number;
}
const r = globalThis as unknown as { __agoraRequests?: Set<Request> };
const requests = (r.__agoraRequests ??= new Set());
const MAX_AGENTS = 24;
const MAX_REQUESTS = 3;

/** Lance une demande si la machine et la personne ont encore de la place, sinon lève une HttpError affichable telle quelle. */
export function launch(userId: string, agents: number, work: () => Promise<void>): void {
  const mine = [...requests].filter((q) => q.userId === userId).length;
  if (mine >= MAX_REQUESTS)
    throw new HttpError(429, `${nameOf(userId) ?? 'Cette personne'} a déjà ${MAX_REQUESTS} demandes en cours. Attendez que l’une se termine ou arrêtez-la, puis réessayez.`);
  const busy = [...requests].reduce((n, q) => n + q.agents, 0);
  if (busy + agents > MAX_AGENTS) throw new HttpError(429, 'Trop d’agents travaillent en ce moment. Attendez qu’une réponse se termine, puis réessayez.');
  const request = { userId, agents };
  requests.add(request);
  work()
    .catch(console.error)
    .finally(() => requests.delete(request));
}

/** Faux dès que le message ou son problème est supprimé : le rediffuser le ferait réapparaître à l'écran. */
export const present = (id: string) => !!get('SELECT 1 FROM messages WHERE id = ? AND deleted_at IS NULL', id);

export type Outcome = { ok: true; text: string } | { ok: false; error: string };

/** Fait parler un agent dans un message déjà créé. Ne rejette jamais. `parent` : signal du débat dont il fait partie. */
export async function speak(message: Message, agent: Agent, ask: Ask, parent?: AbortSignal): Promise<Outcome> {
  const { id, problemId, threadId } = message;
  const control = new AbortController();
  runs.set(id, control);
  let text = '';
  let timer: NodeJS.Timeout | undefined;
  const write = (patch: Parameters<typeof patchMessage>[1]) => (present(id) ? patchMessage(id, { ...patch, text }) : control.abort());

  try {
    text = await runAgent(agent, ask, {
      signal: parent ? AbortSignal.any([control.signal, parent]) : control.signal,
      onText(delta) {
        text += delta;
        emit({ type: 'delta', id, problemId, threadId, text: delta });
        // Le texte complet repart avec chaque écriture : un client arrivé en cours de route, ou qui a lu la base
        // entre deux écritures, se recale. `text` contient alors tous les deltas émis, rien n'est perdu ni doublé.
        timer ??= setTimeout(() => {
          timer = undefined;
          write({ status: 'streaming' });
        }, 500);
      },
    });
    clearTimeout(timer);
    write({ status: 'done', error: null });
    return { ok: true, text };
  } catch (e) {
    clearTimeout(timer);
    if (e instanceof Stopped) {
      write({ status: 'stopped', error: null });
      return { ok: false, error: `${agent.name} a été arrêté.` };
    }
    if (!(e instanceof AgentError)) console.error(e);
    const error = e instanceof AgentError ? e.message : `${agent.name} n’a pas pu répondre. Réessayez.`;
    write({ status: 'error', error });
    return { ok: false, error };
  } finally {
    runs.delete(id);
  }
}
