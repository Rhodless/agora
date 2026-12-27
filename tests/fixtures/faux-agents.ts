// Remplace engine/run.ts dans tests/engine-debate.test.ts : les erreurs sont les vraies, les réponses viennent du test.
import type { runAgent as Real } from '../../src/lib/server/engine/run.ts';

export { AgentError, Stopped } from '../../src/lib/server/engine/run.ts';
export const fake: { run: typeof Real } = { run: async () => '' };
export const runAgent: typeof Real = (...args) => fake.run(...args);
