import type { Solution, SolutionPatch } from '../types';

/**
 * The solutions of a problem as the server will return them after this change. Taking a place moves everything between
 * the old one and the new one.
 */
export function patchSolution(list: Solution[], id: string, patch: Omit<SolutionPatch, 'seen'>): Solution[] {
  const from = list.find((s) => s.id === id)?.position;
  const to = patch.position;
  return list.map((s) => {
    if (s.id === id) return { ...s, ...patch };
    if (from === undefined || to === undefined) return s;
    const between = to > from ? s.position > from && s.position <= to : s.position < from && s.position >= to;
    return between ? { ...s, position: s.position + (to > from ? -1 : 1) } : s;
  });
}
