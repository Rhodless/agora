import type { Agent, AgentId, ModelOption, Priority, ProblemStatus, SolutionStatus, VoteValue } from './types';

export const TAG_COLORS = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

// Classes écrites en entier : Tailwind ne voit pas les noms construits à la volée.
export const TAG_CLASS: Record<TagColor, string> = {
  gray: 'bg-tag-gray text-tag-gray-ink',
  brown: 'bg-tag-brown text-tag-brown-ink',
  orange: 'bg-tag-orange text-tag-orange-ink',
  yellow: 'bg-tag-yellow text-tag-yellow-ink',
  green: 'bg-tag-green text-tag-green-ink',
  blue: 'bg-tag-blue text-tag-blue-ink',
  purple: 'bg-tag-purple text-tag-purple-ink',
  pink: 'bg-tag-pink text-tag-pink-ink',
  red: 'bg-tag-red text-tag-red-ink',
};

type Label = { label: string; color: TagColor };

export const STATUS: Record<ProblemStatus, Label> = {
  ouvert: { label: 'Ouvert', color: 'gray' },
  debat: { label: 'En débat', color: 'blue' },
  a_trancher: { label: 'À trancher', color: 'yellow' },
  decide: { label: 'Décidé', color: 'green' },
  abandonne: { label: 'Abandonné', color: 'brown' },
};
export const PRIORITY: Record<Priority, Label> = {
  urgente: { label: 'Urgente', color: 'red' },
  haute: { label: 'Haute', color: 'orange' },
  moyenne: { label: 'Moyenne', color: 'yellow' },
  basse: { label: 'Basse', color: 'gray' },
};
export const SOLUTION_STATUS: Record<SolutionStatus, Label> = {
  proposee: { label: 'Proposée', color: 'gray' },
  compromis: { label: 'Compromis', color: 'yellow' },
  retenue: { label: 'Retenue', color: 'green' },
  ecartee: { label: 'Écartée', color: 'red' },
};
export const VOTE: Record<VoteValue, Label> = {
  valide: { label: 'Valide', color: 'green' },
  reserve: { label: 'Avec réserve', color: 'yellow' },
  refuse: { label: 'Refuse', color: 'red' },
};

/** Niveaux de réflexion : dans un menu, puis dans une phrase. */
const EFFORT: Record<string, [string, string]> = {
  none: ['Aucune', 'sans réflexion'],
  minimal: ['Minimal', 'réflexion minimale'],
  low: ['Faible', 'réflexion faible'],
  medium: ['Moyen', 'réflexion moyenne'],
  high: ['Élevé', 'réflexion élevée'],
  xhigh: ['Très élevé', 'réflexion très élevée'],
  max: ['Maximal', 'réflexion maximale'],
  ultra: ['Ultra', 'réflexion ultra'],
};
export const effortLabel = (e: string) => (e ? (EFFORT[e]?.[0] ?? e) : 'Par défaut');

/** « Opus 5.6, réflexion élevée », ou l'éditeur quand l'agent suit en tout son CLI. */
export function modelDetail(a: Pick<Agent, 'id' | 'vendor' | 'model' | 'effort'>, models: Record<AgentId, ModelOption[]> | undefined): string {
  if (!a.model && !a.effort) return a.vendor;
  const model = a.model ? (models?.[a.id].find((m) => m.id === a.model)?.name ?? a.model) : 'Modèle par défaut';
  return a.effort ? `${model}, ${EFFORT[a.effort]?.[1] ?? a.effort}` : model;
}

/** Couleur stable d'une étiquette libre, déduite de son texte. */
export function tagColor(tag: string): TagColor {
  let h = 0;
  for (const c of tag) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return TAG_COLORS[h % TAG_COLORS.length];
}

const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const dayYear = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
const longDay = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

export const formatTime = (t: number) => time.format(t);

/** « à l’instant », « il y a 12 min », « 14:32 », « hier », « 3 déc. » */
export function formatAgo(t: number, now = Date.now()): string {
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return 'à l’instant';
  if (min < 60) return `il y a ${min} min`;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return time.format(t);
  if (days === 1) return 'hier';
  return new Date(t).getFullYear() === new Date(now).getFullYear() ? day.format(t) : dayYear.format(t);
}

/** `formatAgo` dans une phrase : « à 14:32 », « le 3 déc. ». */
export function agoInSentence(t: number, now = Date.now()): string {
  const s = formatAgo(t, now);
  return /^\d+:/.test(s) ? `à ${s}` : /^\d/.test(s) ? `le ${s}` : s;
}

/** Séparateur de jour dans une conversation. */
export function formatDay(t: number, now = Date.now()): string {
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return 'Aujourd’hui';
  if (days === 1) return 'Hier';
  const s = longDay.format(t);
  return s[0].toUpperCase() + s.slice(1);
}
