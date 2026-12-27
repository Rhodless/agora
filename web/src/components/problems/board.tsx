'use client';

import { ArrowsLeftRightIcon, ChatCircleTextIcon, LightbulbIcon } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { type DragEvent, Fragment, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { IconButton } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { useLabels } from '@/lib/labels';
import { Link } from '@/lib/router';
import type { ProblemSummary } from '@/lib/types';
import { ColumnMenu } from './column-menu';
import { type Edit, NewLine, Signal, titleOf, useGlide } from './parts';
import { Owner, PriorityPill, ProblemIcon, StatusPicker, StatusPill, TagPill } from './pickers';
import { type Sort, sortProblems } from './view';

const GAP = 12;
/** Under this width the board scrolls: every column keeps the room of a card. */
export const boardWidth = (columns: number) => columns * (208 + GAP);
const BoardColumns = ({ count, children }: { count: number; children: ReactNode }) => (
  <div className="grid items-start" style={{ gap: GAP, gridTemplateColumns: `repeat(${count}, minmax(0, 360px))` }}>
    {children}
  </div>
);
const Head = ({ status, count, children }: { status: string; count?: number; children?: ReactNode }) => (
  <div className="sticky top-0 z-20 flex h-10 items-center gap-2 bg-inherit px-2 text-sm">
    <h2 className="flex min-w-0 font-[400]">
      <StatusPill value={status} />
    </h2>
    {count !== undefined && <span className="text-soft tabular-nums">{count}</span>}
    {children}
  </div>
);

const CARD = 'rounded-lg bg-paper shadow-[inset_0_0_0_1px_var(--color-line)]';

function Card({
  p,
  held,
  onEdit,
  onHold,
  refocus,
}: {
  p: ProblemSummary;
  held: boolean;
  onEdit: Edit;
  onHold: (id: string | null) => void;
  refocus: RefObject<string | null>;
}) {
  const t = useT('problems');
  const box = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLButtonElement>(null);

  // Moved to another column from the keyboard, the card is mounted elsewhere: focus follows it.
  useEffect(() => {
    if (refocus.current !== p.id) return;
    refocus.current = null;
    menu.current?.focus({ preventScroll: true });
    // Only as far as needed: the browser would put it in the middle.
    menu.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [p.id, refocus]);

  const onDragStart = (e: DragEvent) => {
    e.dataTransfer.setData('text/plain', titleOf(p));
    e.dataTransfer.effectAllowed = 'move';
    // Preview: a sharp, slightly tilted copy instead of the browser's translucent capture.
    const { left, top, width } = box.current!.getBoundingClientRect();
    const ghost = document.createElement('div');
    ghost.style.cssText = `position:fixed;top:-1000px;left:0;width:${width + 24}px;padding:12px;pointer-events:none`;
    const copy = box.current!.cloneNode(true) as HTMLElement;
    copy.style.cssText = 'transform:rotate(1.5deg);box-shadow:var(--shadow-pop)';
    ghost.append(copy);
    document.body.append(ghost);
    e.dataTransfer.setDragImage(ghost, e.clientX - left + 12, e.clientY - top + 12);
    // On the next tick: touching the source during dragstart cancels the drag in Chrome.
    setTimeout(() => {
      ghost.remove();
      onHold(p.id);
    });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: for the mouse, the menu of the card moves it from the keyboard.
    <div
      ref={box}
      draggable
      onDragStart={onDragStart}
      onDragEnd={() => onHold(null)}
      className={cn(
        'group relative cursor-grab transition-colors duration-100',
        CARD,
        held ? 'bg-hover shadow-none *:invisible' : 'hover:bg-wash',
      )}
    >
      <div className="px-3 pt-2.5 pb-3">
        <div className="flex items-start gap-1.5 pointer-coarse:pr-6">
          <ProblemIcon icon={p.icon} />
          <Link
            href={`/p/${p.id}`}
            title={titleOf(p)}
            draggable={false}
            className={cn(
              'line-clamp-3 min-w-0 text-sm leading-5 break-words after:absolute after:inset-0 after:rounded-lg',
              p.unread ? 'font-semibold' : 'font-[550]',
              !p.title && 'text-faint',
            )}
          >
            {titleOf(p)}
          </Link>
          {(p.busy || p.unread) && (
            <span className="ml-auto flex h-5 items-center">
              <Signal p={p} />
            </span>
          )}
        </div>
        <div className="mt-2 flex flex-wrap gap-1">
          <PriorityPill value={p.priority} />
          {p.tags.map((tag) => (
            <TagPill key={tag} value={tag} />
          ))}
        </div>
        {(p.ownerId || p.solutionCount > 0 || p.messageCount > 0) && (
          <div className="mt-2.5 flex min-h-5 items-center gap-3 text-xs text-soft">
            {p.ownerId && <Owner id={p.ownerId} />}
            <span className="ml-auto flex shrink-0 items-center gap-2.5 tabular-nums">
              {p.solutionCount > 0 && (
                <span className="flex items-center gap-1">
                  <LightbulbIcon size={14} weight="fill" className="text-icon" aria-label={t('columns.solutions')} />
                  {p.solutionCount}
                </span>
              )}
              {p.messageCount > 0 && (
                <span className="flex items-center gap-1">
                  <ChatCircleTextIcon
                    size={14}
                    weight="fill"
                    className="text-icon"
                    aria-label={t('columns.messages')}
                  />
                  {p.messageCount}
                </span>
              )}
            </span>
          </div>
        )}
      </div>
      <div className="absolute top-1.5 right-1.5 z-10 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 has-data-[state=open]:opacity-100 pointer-coarse:opacity-100">
        <StatusPicker
          value={p.status}
          onChange={(status) => {
            refocus.current = p.id;
            // If a filter hides the card, it must not take focus back later.
            setTimeout(() => (refocus.current = null), 500);
            onEdit(p.id, { status });
          }}
        >
          <IconButton ref={menu} size={24} label={t('changeStatus')} className="bg-paper">
            <ArrowsLeftRightIcon size={14} weight="bold" />
          </IconButton>
        </StatusPicker>
      </div>
    </div>
  );
}

export function ProblemBoard({ list, sort, onEdit }: { list: ProblemSummary[]; sort: Sort; onEdit: Edit }) {
  const t = useT('problems');
  const labels = useLabels();
  const locale = useLocale();
  const [heldId, setHeld] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const refocus = useRef<string | null>(null);
  const glide = useGlide(list.length);
  const held = list.find((p) => p.id === heldId);

  const hold = (id: string | null) => {
    setHeld(id);
    setOver(null);
  };

  return (
    <BoardColumns count={labels.statuses.length}>
      {labels.statuses.map((column) => {
        const status = column.id;
        const items = list.filter((p) => p.status === status);
        const order = items.map((p) => p.id).join();
        const target = !!held && over === status && held.status !== status;
        // The sort decides the place: the mark shows where the card will really land, not where the pointer is.
        const landing = target
          ? sortProblems([...items, { ...held, status, updatedAt: Date.now() }], sort, locale, labels).findIndex(
              (p) => p.id === held.id,
            )
          : -1;
        const mark = (
          <span aria-hidden className="pointer-events-none relative z-10 block h-0">
            <span className="absolute inset-x-0 -top-[5px] h-0.5 animate-fade rounded-full bg-blue" />
          </span>
        );
        return (
          <section
            key={status}
            aria-label={column.name}
            onDragOver={(e) => {
              if (!held) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (over !== status) setOver(status);
            }}
            onDragLeave={(e) =>
              !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver((o) => (o === status ? null : o))
            }
            onDrop={(e) => {
              if (!held) return;
              e.preventDefault();
              // The card changes column before dragend, which will therefore never come: release it here.
              hold(null);
              if (held.status !== status) onEdit(held.id, { status });
            }}
            className={cn(
              'group/column min-h-[60vh] rounded-xl px-1.5 pb-1.5 transition-colors duration-150',
              target ? 'bg-blue-wash' : 'bg-side',
            )}
          >
            <Head status={status} count={items.length}>
              <ColumnMenu status={column} />
            </Head>
            {items.map((p, i) => (
              <Fragment key={p.id}>
                {landing === i && mark}
                <motion.div {...glide(order)} className="pb-2">
                  <Card p={p} held={heldId === p.id} onEdit={onEdit} onHold={hold} refocus={refocus} />
                </motion.div>
              </Fragment>
            ))}
            {landing === items.length && mark}
            <NewLine status={status} label={t('new')} className="w-full" />
          </section>
        );
      })}
    </BoardColumns>
  );
}

/** Five columns until the statuses are known. */
export function BoardSkeleton() {
  const { statuses } = useLabels();
  const ids = statuses.length ? statuses.map((s) => s.id) : ['1', '2', '3', '4', '5'];
  return (
    <BoardColumns count={ids.length}>
      {ids.map((status, c) => (
        <div key={status} className="min-h-[60vh] rounded-xl bg-side px-1.5 pb-1.5">
          <Head status={status} />
          {Array.from({ length: [3, 2, 2, 3, 1][c] ?? 0 }, (_, i) => (
            <div key={i} className={cn(CARD, 'mb-2 px-3 pt-3 pb-3')}>
              <div className="flex gap-1.5">
                <Skeleton className="size-4" />
                <Skeleton className={cn('h-3.5', i % 2 ? 'w-1/2' : 'w-3/4')} />
              </div>
              <div className="mt-3 flex gap-1">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-5 w-20" />
              </div>
              <Skeleton className="mt-3 h-4 w-24" />
            </div>
          ))}
        </div>
      ))}
    </BoardColumns>
  );
}
