'use client';

import { ArrowsLeftRightIcon, ChatCircleTextIcon, LightbulbIcon } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { type DragEvent, Fragment, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { IconButton } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { useDirectory } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { STATUS } from '@/lib/labels';
import { PROBLEM_STATUSES, type ProblemStatus, type ProblemSummary } from '@/lib/types';
import { type Edit, GLIDE, NewLine, Signal, titleOf, useSettled } from './parts';
import { PriorityPill, ProblemIcon, StatusPicker, StatusPill, TagPill } from './pickers';
import { type Sort, sortProblems } from './view';

const Columns = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-5 items-start gap-3">{children}</div>;
const Head = ({ status, count }: { status: ProblemStatus; count?: number }) => (
  <h2 className="sticky top-0 z-10 flex h-10 items-center gap-2 bg-inherit px-2 text-sm font-normal">
    <StatusPill value={status} />
    {count !== undefined && <span className="text-soft tabular-nums">{count}</span>}
  </h2>
);

const CARD = 'rounded-lg bg-paper shadow-[inset_0_0_0_1px_var(--color-line)]';

function Card({ p, held, onEdit, onHold, refocus }: { p: ProblemSummary; held: boolean; onEdit: Edit; onHold: (id: string | null) => void; refocus: RefObject<string | null> }) {
  const { name } = useDirectory();
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLButtonElement>(null);

  // Changée de colonne au clavier, la carte est remontée ailleurs : le focus la suit.
  useEffect(() => {
    if (refocus.current !== p.id) return;
    refocus.current = null;
    menu.current?.focus();
  }, [p.id, refocus]);

  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData('text/plain', titleOf(p));
    e.dataTransfer.effectAllowed = 'move';
    // Aperçu : une copie nette et légèrement inclinée, au lieu de la capture translucide du navigateur.
    const { left, top, width } = box.current!.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.style.cssText = `position:fixed;top:-1000px;left:0;width:${width + 24}px;padding:12px;pointer-events:none`;
    const copy = box.current!.cloneNode(true) as HTMLElement;
    copy.style.cssText = 'transform:rotate(1.5deg);box-shadow:var(--shadow-pop)';
    ghost.append(copy);
    document.body.append(ghost);
    e.dataTransfer.setDragImage(ghost, e.clientX - left + 12, e.clientY - top + 12);
    // Au tour suivant : retoucher la source pendant dragstart annule le glisser dans Chrome.
    setTimeout(() => {
      ghost.remove();
      onHold(p.id);
    });
  };

  return (
    <div
      ref={box}
      draggable
      onDragStart={onDragStart}
      onDragEnd={() => onHold(null)}
      className={cn('group relative cursor-grab transition-colors duration-100', CARD, held ? 'bg-hover shadow-none *:invisible' : 'hover:bg-wash')}
    >
      <div className="px-3 pt-2.5 pb-3">
        <div className="flex items-start gap-1.5 pointer-coarse:pr-6">
          <ProblemIcon icon={p.icon} />
          <Link
            href={`/p/${p.id}`}
            draggable={false}
            className={cn('line-clamp-3 min-w-0 text-sm leading-5 break-words after:absolute after:inset-0 after:rounded-lg', p.unread ? 'font-semibold' : 'font-[550]', !p.title && 'text-faint')}
          >
            {titleOf(p)}
          </Link>
          {(p.busy || p.unread) && <span className="ml-auto flex h-5 items-center"><Signal p={p} /></span>}
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          <PriorityPill value={p.priority} />
          {p.tags.map((t) => <TagPill key={t} value={t} />)}
        </div>
        {(p.ownerId || p.solutionCount > 0 || p.messageCount > 0) && (
          <div className="mt-2.5 flex items-center gap-3 text-xs text-soft">
            {p.ownerId && (
              <span className="flex min-w-0 items-center gap-1.5"><ActorAvatar kind="user" id={p.ownerId} size={18} /><span className="truncate">{name(p.ownerId)}</span></span>
            )}
            <span className="ml-auto flex shrink-0 items-center gap-2.5 tabular-nums">
              {p.solutionCount > 0 && <span className="flex items-center gap-1"><LightbulbIcon size={14} weight="fill" className="text-faint" aria-label="Solutions" />{p.solutionCount}</span>}
              {p.messageCount > 0 && <span className="flex items-center gap-1"><ChatCircleTextIcon size={14} weight="fill" className="text-faint" aria-label="Messages" />{p.messageCount}</span>}
            </span>
          </div>
        )}
      </div>
      <div className="absolute top-1.5 right-1.5 z-10 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:opacity-100">
        <StatusPicker
          value={p.status}
          onChange={(status) => {
            refocus.current = p.id;
            // Si un filtre masque la carte, elle ne doit pas reprendre le focus plus tard.
            setTimeout(() => (refocus.current = null), 500);
            onEdit(p.id, { status });
          }}
        >
          <IconButton ref={menu} size={24} label="Changer le statut" className="bg-paper"><ArrowsLeftRightIcon size={14} weight="bold" /></IconButton>
        </StatusPicker>
      </div>
    </div>
  );
}

export function ProblemBoard({ list, sort, onEdit }: { list: ProblemSummary[]; sort: Sort; onEdit: Edit }) {
  const [heldId, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<ProblemStatus | null>(null);
  const refocus = useRef<string | null>(null);
  const settled = useSettled();
  const held = list.find((p) => p.id === heldId);

  const hold = (id: string | null) => {
    setHeld(id);
    setOver(null);
  };

  return (
    <Columns>
      {PROBLEM_STATUSES.map((status) => {
        const items = list.filter((p) => p.status === status);
        const order = items.map((p) => p.id).join();
        const target = !!held && over === status && held.status !== status;
        // Le tri décide de la place : le repère montre où la carte se posera vraiment, pas où est le curseur.
        const landing = target ? sortProblems([...items, { ...held, status, updatedAt: Date.now() }], sort).findIndex((p) => p.id === held.id) : -1;
        const mark = <span aria-hidden className="pointer-events-none relative z-10 block h-0"><span className="absolute inset-x-0 -top-[5px] h-0.5 animate-fade rounded-full bg-blue" /></span>;
        return (
          <section
            key={status}
            aria-label={STATUS[status].label}
            onDragOver={(e) => {
              if (!held) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (over !== status) setOver(status);
            }}
            onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver((o) => (o === status ? null : o))}
            onDrop={(e) => {
              if (!held) return;
              e.preventDefault();
              // La carte change de colonne avant dragend, qui n'arrivera donc pas : on relâche ici.
              hold(null);
              if (held.status !== status) onEdit(held.id, { status });
            }}
            className={cn('min-h-[60vh] rounded-xl px-1.5 pb-1.5 transition-colors duration-150', target ? 'bg-blue-wash' : 'bg-side')}
          >
            <Head status={status} count={items.length} />
            {items.map((p, i) => (
              <Fragment key={p.id}>
                {landing === i && mark}
                <motion.div
                  layout="position"
                  layoutDependency={order}
                  transition={GLIDE}
                  initial={settled.current ? { opacity: 0 } : false}
                  animate={{ opacity: 1 }}
                  className="pb-2"
                >
                  <Card p={p} held={heldId === p.id} onEdit={onEdit} onHold={hold} refocus={refocus} />
                </motion.div>
              </Fragment>
            ))}
            {landing === items.length && mark}
            <NewLine status={status} label="Nouveau" className="w-full" />
          </section>
        );
      })}
    </Columns>
  );
}

export const BoardSkeleton = () => (
  <Columns>
    {PROBLEM_STATUSES.map((status, c) => (
      <div key={status} className="min-h-[60vh] rounded-xl bg-side px-1.5 pb-1.5">
        <Head status={status} />
        {Array.from({ length: [3, 2, 2, 3, 1][c] }, (_, i) => (
          <div key={i} className={cn(CARD, 'mb-2 px-3 pt-3 pb-3')}>
            <div className="flex gap-1.5"><Skeleton className="size-4" /><Skeleton className={cn('h-3.5', i % 2 ? 'w-1/2' : 'w-3/4')} /></div>
            <div className="mt-3 flex gap-1"><Skeleton className="h-5 w-16" /><Skeleton className="h-5 w-20" /></div>
            <Skeleton className="mt-3 h-4 w-24" />
          </div>
        ))}
      </div>
    ))}
  </Columns>
);
