'use client';

import { PlusIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { Spinner } from '@/components/ui/controls';
import { Tip } from '@/components/ui/overlay';
import { keys, usePatchProblem } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { common, useT } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import type { ProblemPatch, ProblemSummary } from '@/lib/types';

export type Edit = (id: string, patch: ProblemPatch) => void;

const NONE: ReadonlyMap<string, ProblemSummary> = new Map();

/**
 * Edits a problem from a list. With `hold`, keeps aside how it was before: its row stays under the pointer, where the
 * next property can be changed too, instead of leaving for the place its new values give it. `release` lets it go.
 */
export function useEdit(hold: boolean) {
  const qc = useQueryClient();
  const { mutate } = usePatchProblem();
  const [held, setHeld] = useState(NONE);
  const release = useCallback(() => setHeld(NONE), []);
  const onEdit: Edit = useCallback(
    (id, patch) => {
      const p = hold && qc.getQueryData<ProblemSummary[]>(keys.problems)?.find((x) => x.id === id);
      if (p) setHeld((h) => (h.has(id) ? h : new Map(h).set(id, p)));
      mutate({ id, ...patch });
    },
    [qc, mutate, hold],
  );
  return { held, release, onEdit };
}

/** False on the first render: what is already there shows without animation, only later arrivals fade in. */
export function useSettled() {
  const settled = useRef(false);
  useEffect(() => void (settled.current = true), []);
  return settled;
}

const GLIDE = { duration: 0.2, ease: EASE };
/** With more rows, measuring them all freezes the page for longer than the movement lasts. */
const GLIDE_MAX = 100;

/** Rows glide to their new place when `order` changes, and later arrivals fade in. A long list changes at once. */
export function useGlide(count: number) {
  const settled = useSettled();
  const still = count > GLIDE_MAX;
  return (order: string) => ({
    layout: !still && ('position' as const),
    layoutDependency: order,
    transition: GLIDE,
    initial: settled.current && !still ? { opacity: 0 } : false,
    animate: { opacity: 1 },
  });
}

export function NewLine({ status, label, className }: { status?: string; label?: string; className?: string }) {
  const t = useT('problems');
  const { create, pending } = useNewProblem();
  return (
    <button
      type="button"
      aria-busy={pending || undefined}
      disabled={pending}
      onClick={() => create({ status })}
      className={cn(
        'flex h-9 items-center gap-2 rounded-md px-2 text-left text-sm text-soft transition-colors duration-100 hover:bg-hover hover:text-ink active:bg-active pointer-coarse:min-h-10',
        className,
      )}
    >
      {/* As wide as the icon of a problem: the words line up with the titles. */}
      <span className="flex w-[19px] shrink-0 justify-center">
        {pending ? <Spinner size={14} /> : <PlusIcon size={14} weight="bold" />}
      </span>
      {label ?? t('newProblem')}
    </button>
  );
}

/** Unread: a blue dot. Agent at work: a ring. One takes the place of the other. */
export function Signal({ p }: { p: ProblemSummary }) {
  const t = useT('problems');
  if (p.busy)
    return (
      <Tip label={t('agentBusy')}>
        <span role="img" aria-label={t('agentBusy')} className="relative z-10 inline-flex shrink-0 text-blue">
          <Spinner size={14} />
        </span>
      </Tip>
    );
  return p.unread ? (
    <span role="img" aria-label={t('unread')} className="size-2 shrink-0 rounded-full bg-blue" />
  ) : null;
}

export const titleOf = (p: ProblemSummary) => p.title || common('untitled');
