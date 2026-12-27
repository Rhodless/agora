import { STATUS_KINDS } from '../../lib/client/labels.ts';
import type { Status, StatusKind } from '../../lib/types.ts';
import { moved } from '../models/util.ts';

// The page is one list of rows, by id. The stages are rows too, which nobody can move: a status belongs to the one
// above it, so moving it past a stage changes its stage.

const STAGE = 'stage:';
export const stageRow = (kind: StatusKind) => STAGE + kind;
export const stageOf = (row: string) => STATUS_KINDS.find((kind) => row === stageRow(kind));

export const rowsOf = (statuses: Pick<Status, 'id' | 'kind'>[]) =>
  STATUS_KINDS.flatMap((kind) => [stageRow(kind), ...statuses.filter((s) => s.kind === kind).map((s) => s.id)]);

/** Nothing goes above the first stage. */
export const isOrder = (rows: string[]) => !rows.some(stageOf) || !!stageOf(rows[0] ?? '');

/** What to send once a row is in its place. Priorities have no stage. */
export function placeOf(rows: string[], id: string): { kind?: StatusKind; position: number } {
  const above = rows.slice(0, rows.indexOf(id));
  const kind = above.map(stageOf).findLast(Boolean);
  return { ...(kind && { kind }), position: above.filter((row) => !stageOf(row)).length };
}

/** Its place among the rows of its stage, for people: from 1. */
export function rankOf(rows: string[], id: string): { position: number; total: number } {
  const at = rows.indexOf(id);
  const start = rows.findLastIndex((row, i) => i < at && !!stageOf(row)) + 1;
  const end = rows.findIndex((row, i) => i > at && !!stageOf(row));
  return { position: at - start + 1, total: (end < 0 ? rows.length : end) - start };
}

/** One row up or down, into the next stage from the edge of one. `null` when there is nowhere to go. */
export function step(rows: string[], id: string, by: 1 | -1): string[] | null {
  const from = rows.indexOf(id);
  const next = moved(rows, from, from + by);
  return from < 0 || !rows[from + by] || !isOrder(next) ? null : next;
}

/** Where its problems would go if it were deleted: to its neighbour, of the same stage if there is one. */
export function heirOf<T extends { id: string; kind?: StatusKind }>(list: T[], id: string): T | undefined {
  const at = list.findIndex((l) => l.id === id);
  const near = list
    .filter((l) => l.id !== id)
    .toSorted((a, b) => Math.abs(list.indexOf(a) - at) - Math.abs(list.indexOf(b) - at));
  return near.find((l) => l.kind === list[at]?.kind) ?? near[0];
}

/**
 * The name to save for what was typed, or `undefined` when nothing changes. `builtIn`: the name Agora gives it, which it
 * takes back, in the language of each reader, when it is typed again or when nothing is.
 */
export function nameToSave(typed: string, stored: string | null, builtIn: string | null): string | null | undefined {
  const name = typed.trim();
  const next = !name || name === builtIn ? (builtIn === null ? stored : null) : name;
  return next === stored ? undefined : next;
}
