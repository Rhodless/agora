import type { ProblemStatus, ProblemSummary } from '../../lib/types.ts';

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

/** What the browser kept under `shell`, with the defaults for what is missing or damaged. */
export function readPrefs(kept: Partial<ShellPrefs> | null): ShellPrefs {
  return {
    width: typeof kept?.width === 'number' ? clampWidth(kept.width) : 248,
    open: kept?.open !== false,
    closed: Array.isArray(kept?.closed) ? kept.closed.filter((s) => typeof s === 'string') : [],
  };
}
