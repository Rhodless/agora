import type { ProblemStatus, ProblemSummary } from '../../lib/types.ts';

/** Where the browser keeps them. Read during the first render: the sidebar has its width and its folded sections at once. */
export const SHELL_KEY = 'agora-shell';
export const SIDE_MIN = 200;
export const SIDE_MAX = 360;

export interface ShellPrefs {
  width: number;
  open: boolean;
  /** Folded sections of the sidebar. */
  closed: string[];
}

const CURRENT: ProblemStatus[] = ['open', 'debating', 'to_decide'];
/** "In progress" section of the sidebar. */
export const isCurrent = (p: ProblemSummary) => CURRENT.includes(p.status);

export const clampWidth = (w: number) => Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(w)));

export function readPrefs(raw: string | null): ShellPrefs {
  let p: Partial<ShellPrefs> | null = null;
  try {
    p = JSON.parse(raw ?? 'null');
  } catch {
    // Unreadable: defaults.
  }
  return {
    width: typeof p?.width === 'number' ? clampWidth(p.width) : 248,
    open: p?.open !== false,
    closed: Array.isArray(p?.closed) ? p.closed.filter((s) => typeof s === 'string') : [],
  };
}
