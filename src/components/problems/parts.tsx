'use client';

import { PlusIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { Spinner } from '@/components/ui/controls';
import { Tip } from '@/components/ui/overlay';
import { keys, type ProblemPatch, usePatchProblem } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import type { ProblemStatus, ProblemSummary } from '@/lib/types';

export type Edit = (id: string, patch: ProblemPatch) => void;

/** Modifie un problème depuis une liste. La date avance tout de suite : trié par mise à jour, il prend sa place en une fois. */
export function useEdit(): Edit {
  const qc = useQueryClient();
  const { mutate } = usePatchProblem();
  return useCallback(
    (id, patch) => {
      qc.setQueryData<ProblemSummary[]>(keys.problems, (l) => l?.map((p) => (p.id === id ? { ...p, updatedAt: Date.now() } : p)));
      mutate({ id, ...patch });
    },
    [qc, mutate],
  );
}

/** Faux au premier rendu : ce qui est déjà là s'affiche sans animation, seul ce qui arrive ensuite apparaît en fondu. */
export function useSettled() {
  const settled = useRef(false);
  useEffect(() => void (settled.current = true), []);
  return settled;
}

export const GLIDE = { duration: 0.2, ease: [0.22, 0.8, 0.24, 1] as const };

export function NewLine({ status, label = 'Nouveau problème', className }: { status?: ProblemStatus; label?: string; className?: string }) {
  const { create, pending } = useNewProblem();
  return (
    <button
      type="button"
      aria-busy={pending || undefined}
      disabled={pending}
      onClick={() => create({ status })}
      className={cn('flex h-9 items-center gap-2 rounded-md px-2 text-left text-sm text-soft transition-colors duration-100 hover:bg-hover hover:text-ink active:bg-active pointer-coarse:min-h-10', className)}
    >
      {pending ? <Spinner size={14} /> : <PlusIcon size={14} weight="bold" />}
      {label}
    </button>
  );
}

/** Non lu : point bleu. Agent au travail : anneau. L'un prend la place de l'autre. */
export function Signal({ p }: { p: ProblemSummary }) {
  if (p.busy)
    return (
      <Tip label="Un agent répond">
        <span role="img" aria-label="Un agent répond" className="relative z-10 inline-flex shrink-0 text-blue"><Spinner size={14} /></span>
      </Tip>
    );
  return p.unread ? <span role="img" aria-label="Messages non lus" className="size-2 shrink-0 rounded-full bg-blue" /> : null;
}

export const titleOf = (p: ProblemSummary) => p.title || 'Sans titre';
