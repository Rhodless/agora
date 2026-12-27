'use client';

import {
  ArchiveIcon,
  ArrowFatDownIcon,
  ArrowFatUpIcon,
  BugIcon,
  ChartPieSliceIcon,
  ChatCircleIcon,
  CheckCircleIcon,
  CircleHalfIcon,
  CircleIcon,
  ClockIcon,
  EqualsIcon,
  EyeIcon,
  FireIcon,
  FlagIcon,
  type Icon,
  LightningIcon,
  LockIcon,
  PauseCircleIcon,
  QuestionIcon,
  RocketIcon,
  StarIcon,
  TargetIcon,
  ThumbsUpIcon,
  WarningIcon,
  XCircleIcon,
} from '@phosphor-icons/react';
import { createContext, type ReactNode, use, useMemo } from 'react';
import { useLabelData } from './client/api';
import { TAG_COLORS, type TagColor } from './colors';
import { useT } from './i18n';
import { emojiSpacing } from './platform';
import type { Status, StatusKind } from './types';

// Statuses and priorities belong to the workspace. Everything that shows one goes through here, by its id.

/** A dot, drawn by hand: smaller than any glyph. */
const DOT = 'dot';
/** Glyphs people choose from, in the order of the picker. The database keeps the names: never rename one. */
export const ICONS: Record<string, Icon | typeof DOT> = {
  dot: DOT,
  circle: CircleIcon,
  half: CircleHalfIcon,
  progress: ChartPieSliceIcon,
  check: CheckCircleIcon,
  cross: XCircleIcon,
  pause: PauseCircleIcon,
  clock: ClockIcon,
  flag: FlagIcon,
  fire: FireIcon,
  lightning: LightningIcon,
  warning: WarningIcon,
  eye: EyeIcon,
  chat: ChatCircleIcon,
  question: QuestionIcon,
  star: StarIcon,
  lock: LockIcon,
  rocket: RocketIcon,
  bug: BugIcon,
  target: TargetIcon,
  'thumbs-up': ThumbsUpIcon,
  archive: ArchiveIcon,
  'arrow-up': ArrowFatUpIcon,
  'arrow-down': ArrowFatDownIcon,
  equals: EqualsIcon,
};

/** The glyph of a status or a priority, in the colour of its text. `icon`: a name, an emoji, or empty for none. */
export function LabelIcon({ icon, size = 14 }: { icon: string; size?: number }) {
  if (!icon) return null;
  const Glyph = Object.hasOwn(ICONS, icon) ? ICONS[icon] : undefined;
  if (Glyph && Glyph !== DOT)
    return <Glyph aria-hidden size={size} weight={icon === 'equals' ? 'bold' : 'fill'} className="shrink-0" />;
  if (!Glyph && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(icon))
    return (
      <span
        aria-hidden
        style={{ fontSize: size - 1, letterSpacing: emojiSpacing(size) }}
        className="shrink-0 leading-none"
      >
        {icon}
      </span>
    );
  return <span aria-hidden className="size-2 shrink-0 rounded-full bg-current" />;
}

/** A status or a priority, ready to show. */
export interface Label {
  id: string;
  name: string;
  color: TagColor;
  icon: string;
}
export interface StatusLabel extends Label {
  /** What Agora understands of it. `null` while the statuses load. */
  kind: StatusKind | null;
}

export interface Labels {
  /** False until the server has answered, or failed to: names are empty and both lists too. */
  ready: boolean;
  /** In the order of the workspace. */
  statuses: StatusLabel[];
  /** Most urgent first. */
  priorities: Label[];
  /** Never fails: an unknown id has no name, and is gray. */
  status: (id: string) => StatusLabel;
  priority: (id: string) => Label;
}

const LabelsContext = createContext<Labels | null>(null);

/** Computed once for the whole app: every row of a list needs it. */
export function LabelsProvider({ children }: { children: ReactNode }) {
  const { data, isError } = useLabelData();
  const t = useT('common');
  const labels = useMemo((): Labels => {
    // A built-in one never renamed has no name of its own: the reader's language gives it.
    const shown = (group: 'status' | 'priority', l: Omit<Status, 'kind'>): Label => {
      const key = `${group}.${l.id}` as 'status.open';
      return {
        id: l.id,
        name: l.name ?? (t.has(key) ? t(key) : l.id),
        color: TAG_COLORS.find((c) => c === l.color) ?? 'gray',
        icon: l.icon,
      };
    };
    const statuses = (data?.statuses ?? []).map((s) => ({ ...shown('status', s), kind: s.kind }));
    const priorities = (data?.priorities ?? []).map((p) => shown('priority', p));
    const unknown = (id: string): StatusLabel => ({ id, name: '', color: 'gray', icon: '', kind: null });
    return {
      ready: !!data || isError,
      statuses,
      priorities,
      status: (id) => statuses.find((s) => s.id === id) ?? unknown(id),
      priority: (id) => priorities.find((p) => p.id === id) ?? unknown(id),
    };
  }, [data, isError, t]);
  return <LabelsContext value={labels}>{children}</LabelsContext>;
}

/** Name, colour, icon and stage of the statuses and priorities, by id. */
export function useLabels(): Labels {
  const labels = use(LabelsContext);
  if (!labels) throw new Error('useLabels needs a LabelsProvider above it');
  return labels;
}
