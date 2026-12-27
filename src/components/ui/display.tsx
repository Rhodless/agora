'use client';

import { UsersThreeIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';
import { useDirectory } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { TAG_CLASS, type TagColor } from '@/lib/labels';
import type { ActorKind, AgentId } from '@/lib/types';

export const AGENT_LOGO: Record<AgentId, string> = {
  claude: '/agents/claude.svg',
  codex: '/agents/codex.svg',
  muse: '/agents/muse.png',
  gemini: '/agents/gemini.svg',
};

/** Pastille carrée d'un auteur, comme dans Slack : initiale d'une personne, logo d'un agent, groupe pour un débat. */
export function ActorAvatar({ kind, id, size = 20, className }: { kind: ActorKind; id: string; size?: number; className?: string }) {
  const { user } = useDirectory();
  const box = { width: size, height: size, borderRadius: Math.max(4, Math.round(size / 5)) };
  if (id in AGENT_LOGO) {
    return (
      <span style={box} className={cn('inline-flex shrink-0 items-center justify-center bg-paper shadow-[inset_0_0_0_1px_var(--color-line-strong)]', className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={AGENT_LOGO[id as AgentId]} alt="" width={size * 0.62} height={size * 0.62} className="object-contain" style={{ width: size * 0.62, height: size * 0.62 }} />
      </span>
    );
  }
  if (kind !== 'user') {
    return (
      <span style={box} className={cn('inline-flex shrink-0 items-center justify-center bg-ink text-white', className)}>
        <UsersThreeIcon size={size * 0.62} weight="fill" />
      </span>
    );
  }
  const u = user(id);
  return (
    <span
      aria-hidden
      style={{ ...box, fontSize: Math.max(9, size * 0.46) }}
      className={cn('inline-flex shrink-0 items-center justify-center leading-none font-semibold select-none', TAG_CLASS[(u?.color as TagColor) ?? 'gray'] ?? TAG_CLASS.gray, className)}
    >
      {(u?.name ?? '?').trim()[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

/** Étiquette Notion. `dot` pour un statut, sans pour une étiquette libre. */
export const Pill = ({ color, dot, className, children }: { color: TagColor; dot?: boolean; className?: string; children: ReactNode }) => (
  <span className={cn('inline-flex h-5 max-w-full shrink-0 items-center gap-1.5 text-[13px] leading-none whitespace-nowrap', dot ? 'rounded-full px-2' : 'rounded px-1.5', TAG_CLASS[color], className)}>
    {dot && <span className="size-2 shrink-0 rounded-full bg-current" />}
    <span className="truncate py-0.5">{children}</span>
  </span>
);

export const Skeleton = ({ className }: { className?: string }) => <span aria-hidden className={cn('skeleton block h-4', className)} />;

/** État vide : ce qui manque et l'action pour commencer. */
export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col items-center px-6 py-14 text-center">
    <p className="text-[15px] font-semibold">{title}</p>
    {children && <p className="mt-1 max-w-sm text-sm text-soft">{children}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
