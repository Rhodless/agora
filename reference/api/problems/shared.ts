import { z } from 'zod';
import { emit } from '@/lib/server/bus';
import { all, get, run } from '@/lib/server/db';
import { HttpError, notFound } from '@/lib/server/http';
import { emitMessage, getMessage, getProblem, listSolutions } from '@/lib/server/store';
import { type Message, PRIORITIES, PROBLEM_STATUSES, type ProblemDetail, SOLUTION_STATUSES, type Solution } from '@/lib/types';

/* ---------- Validation ---------- */

const text = (max: number, what: string) => z.string(`${what} : texte attendu.`).max(max, `${what} : ${max.toLocaleString('fr-FR')} caractères maximum.`);

const tags = z
  .array(text(200, 'Étiquette').trim().max(40, 'Une étiquette fait 40 caractères au maximum.'), 'Étiquettes invalides.')
  .transform((list) => [...new Map(list.filter(Boolean).map((t) => [t.toLowerCase(), t])).values()])
  .refine((list) => list.length <= 12, '12 étiquettes au maximum.');

export const problemInput = z
  .object({
    title: text(300, 'Titre').trim(),
    icon: text(32, 'Icône').trim(),
    status: z.enum(PROBLEM_STATUSES, 'Statut inconnu.'),
    priority: z.enum(PRIORITIES, 'Priorité inconnue.'),
    tags,
    ownerId: z.string('Responsable invalide.').nullable(),
    decision: text(20_000, 'Décision'),
  })
  .partial();

/** Textes que la personne avait sous les yeux en enregistrant, par champ. */
const seen = z.record(z.string(), z.unknown()).optional();
export const problemPatch = problemInput.extend({ seen });

const points = (what: string) =>
  z.array(text(1000, what).trim(), `${what} : liste attendue.`).max(30, `${what} : 30 lignes maximum.`).transform((l) => l.filter(Boolean));

const solutionFields = z.object({
  title: text(300, 'Titre').trim().min(1, 'Donnez un titre à la solution.'),
  summary: text(20_000, 'Résumé'),
  pros: points('Avantages'),
  cons: points('Inconvénients'),
  compromise: text(5000, 'Compromis'),
  status: z.enum(SOLUTION_STATUSES, 'Statut inconnu.'),
  position: z.int('Position invalide.'),
});
export const newSolution = solutionFields.omit({ position: true }).partial().extend({ title: solutionFields.shape.title });
export const solutionPatch = solutionFields.partial().extend({ seen });

export const messageText = z.string('Écrivez un message.').trim().min(1, 'Écrivez un message.').max(20_000, 'Un message fait 20 000 caractères au maximum.');

/* ---------- Chargement : un problème archivé emporte ses solutions et ses messages ---------- */

export function requireProblem(id: string, userId = ''): ProblemDetail {
  const problem = getProblem(id, userId);
  if (!problem) throw notFound('Ce problème');
  return problem;
}

export function requireSolution(id: string): Solution {
  const row = get<{ problem_id: string }>('SELECT s.problem_id FROM solutions s JOIN problems p ON p.id = s.problem_id WHERE s.id = ? AND p.archived_at IS NULL', id);
  const solution = row && listSolutions(row.problem_id).find((s) => s.id === id);
  if (!solution) throw new HttpError(404, 'Cette solution n’existe pas ou a été supprimée.');
  return solution;
}

export function requireMessage(id: string): Message {
  const message = getMessage(id);
  if (!message || message.deleted) throw notFound('Ce message');
  requireProblem(message.problemId);
  return message;
}

export function requireActiveUser(id: string) {
  if (!get(`SELECT 1 FROM users WHERE id = ? AND status = 'active'`, id)) throw new HttpError(400, 'Ce responsable n’a pas de compte actif.');
}

/* ---------- Règles ---------- */

/** Refuse d'écraser un texte qu'un collègue a changé sans que la personne l'ait vu. `updatedAt` ne suffit pas : un vote ou un débat le change aussi. */
export function refuseStale<T extends object>(before: T, { seen = {}, ...body }: Partial<T> & { seen?: Record<string, unknown> }) {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of Object.keys(body) as (keyof T & string)[]) {
    if (k in seen && !same(seen[k], before[k]) && !same((body as Partial<T>)[k], before[k])) {
      throw new HttpError(409, 'Quelqu’un vient de modifier ce texte. Le vôtre est gardé : relisez, puis enregistrez à nouveau.');
    }
  }
}

/** Une solution retenue vaut décision ; quand il n'en reste aucune, la question est à nouveau à trancher. */
export function syncDecision(problemId: string, wasRetained: boolean, isRetained: boolean) {
  if (isRetained && !wasRetained) {
    run(`UPDATE problems SET status = 'decide', decided_at = ? WHERE id = ? AND status != 'decide'`, Date.now(), problemId);
  } else if (wasRetained && !isRetained) {
    run(
      `UPDATE problems SET status = 'a_trancher', decided_at = NULL WHERE id = ? AND status = 'decide'
       AND NOT EXISTS (SELECT 1 FROM solutions WHERE problem_id = problems.id AND status = 'retenue')`,
      problemId,
    );
  }
}

/** Renumérote les solutions 0..n, après avoir placé `id` au rang `to` s'il est donné. */
export function reorderSolutions(problemId: string, id?: string, to = 0) {
  let ids = all<{ id: string }>('SELECT id FROM solutions WHERE problem_id = ? ORDER BY position, created_at', problemId).map((s) => s.id);
  if (id) {
    ids = ids.filter((x) => x !== id);
    ids.splice(Math.max(0, to), 0, id);
  }
  ids.forEach((x, i) => run('UPDATE solutions SET position = ? WHERE id = ?', i, x));
}

/** Diffuse un message après une suppression : il disparaît, sauf s'il porte encore un fil. */
export function announceMessage(id: string) {
  const m = getMessage(id);
  if (!m) return;
  if (m.deleted && !m.thread) emit({ type: 'message.removed', id, problemId: m.problemId, threadId: m.threadId });
  else emitMessage(id);
}

export function markRead(userId: string, problemId: string, at = Date.now()) {
  run(
    `INSERT INTO reads (user_id, problem_id, read_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id, problem_id) DO UPDATE SET read_at = max(read_at, excluded.read_at)`,
    userId,
    problemId,
    at,
  );
  // Lire la conversation lit aussi ce que la boîte de réception en disait. Un fil se lit quand on l'ouvre : voir problem/view.tsx.
  const { changes } = run(
    'UPDATE notifications SET read_at = ? WHERE user_id = ? AND problem_id = ? AND thread_id IS NULL AND read_at IS NULL AND created_at <= ?',
    Date.now(), userId, problemId, at,
  );
  if (changes) emit({ type: 'notification', userId });
}
