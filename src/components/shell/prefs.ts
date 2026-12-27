import type { ProblemStatus, ProblemSummary } from '../../lib/types.ts';

// Lu par le serveur et par le client : la barre a la bonne largeur et les bonnes lignes dès le premier rendu.
export const SHELL_COOKIE = 'agora_shell';
export const SIDE_MIN = 200;
export const SIDE_MAX = 360;

export interface ShellPrefs {
  width: number;
  open: boolean;
  /** Sections repliées de la barre latérale. */
  closed: string[];
}

const OPEN: ProblemStatus[] = ['ouvert', 'debat', 'a_trancher'];
/** Section « En cours » de la barre. */
export const isCurrent = (p: ProblemSummary) => OPEN.includes(p.status);

export const clampWidth = (w: number) => Math.min(SIDE_MAX, Math.max(SIDE_MIN, Math.round(w)));

export function readPrefs(raw: string | undefined): ShellPrefs {
  let p: Partial<ShellPrefs> | null = null;
  try {
    p = JSON.parse(raw ?? 'null');
  } catch {
    // Cookie illisible : valeurs par défaut.
  }
  return {
    width: typeof p?.width === 'number' ? clampWidth(p.width) : 248,
    open: p?.open !== false,
    closed: Array.isArray(p?.closed) ? p.closed.filter((s) => typeof s === 'string') : [],
  };
}
