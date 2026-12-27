import type { Labels, PriorityPatch, StatusKind, StatusPatch } from '../types.ts';

// What a change of a status or a priority does to the lists, before the server answers. Same rules as
// crates/agora-store/src/labels.rs.

export const STATUS_KINDS = ['open', 'debating', 'to_decide', 'decided', 'dropped'] as const satisfies StatusKind[];

/** Puts `changed` at `position`, itself taken out, and numbers the list from 0. */
function place<T extends { id: string; position: number }>(list: T[], changed: T, position: number | undefined): T[] {
  const others = list.filter((l) => l.id !== changed.id);
  const at = position ?? list.findIndex((l) => l.id === changed.id);
  return others.toSpliced(at, 0, changed);
}
const numbered = <T extends { position: number }>(list: T[]) => list.map((l, position) => ({ ...l, position }));

export function patchStatus(labels: Labels, id: string, { name, kind, color, icon, position }: StatusPatch): Labels {
  const before = labels.statuses.find((s) => s.id === id);
  if (!before) return labels;
  const next = {
    ...before,
    kind: kind ?? before.kind,
    color: color ?? before.color,
    icon: icon ?? before.icon,
    name: name === undefined ? before.name : name,
  };
  // A new kind without a place: at the end of it.
  const to = position ?? (next.kind === before.kind ? undefined : labels.statuses.length);
  const statuses = place(labels.statuses, next, to).toSorted(
    (a, b) => STATUS_KINDS.indexOf(a.kind) - STATUS_KINDS.indexOf(b.kind),
  );
  return { ...labels, statuses: numbered(statuses) };
}

export function patchPriority(labels: Labels, id: string, patch: PriorityPatch): Labels {
  const before = labels.priorities.find((p) => p.id === id);
  if (!before) return labels;
  const next = {
    ...before,
    color: patch.color ?? before.color,
    icon: patch.icon ?? before.icon,
    name: patch.name === undefined ? before.name : patch.name,
  };
  const priorities = place(labels.priorities, next, patch.position).map((p) =>
    patch.default ? { ...p, default: p.id === id } : p,
  );
  return { ...labels, priorities: numbered(priorities) };
}
