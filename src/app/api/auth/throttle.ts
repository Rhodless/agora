const WINDOW = 15 * 60_000;
const MAX = 8;

// ponytail: compteur en mémoire, remis à zéro au redémarrage. À mettre en base si l'app tourne sur plusieurs processus.
const attempts = new Map<string, number[]>();

/** Minutes à attendre si l'une des clés a épuisé ses essais, sinon 0. */
export function waitMinutes(keys: string[], now = Date.now()): number {
  let until = 0;
  for (const key of keys) {
    const recent = (attempts.get(key) ?? []).filter((t) => now - t < WINDOW);
    if (recent.length >= MAX) until = Math.max(until, recent[recent.length - MAX] + WINDOW);
  }
  return Math.max(0, Math.ceil((until - now) / 60_000));
}

/**
 * Compte un essai avant de vérifier le mot de passe : des requêtes simultanées ne passent pas sous la limite.
 * Renvoie de quoi retirer l'essai quand le mot de passe était bon.
 */
export function countAttempt(keys: string[], now = Date.now()): () => void {
  for (const [key, times] of attempts) if (now - times[times.length - 1] >= WINDOW) attempts.delete(key);
  for (const key of keys) attempts.set(key, [...(attempts.get(key) ?? []).filter((t) => now - t < WINDOW), now]);
  return () => {
    for (const key of keys) {
      const times = attempts.get(key) ?? [];
      const i = times.indexOf(now);
      const left = i < 0 ? times : times.toSpliced(i, 1);
      if (left.length) attempts.set(key, left);
      else attempts.delete(key);
    }
  };
}
