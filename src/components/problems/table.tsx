'use client';

import {
  ArrowDownIcon, ArrowUpIcon, CaretDownIcon, ChatCircleTextIcon, CircleHalfIcon, ClockIcon, FlagIcon, type Icon, LightbulbIcon, SidebarSimpleIcon, TagIcon, TextAaIcon, UserIcon,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import Link from 'next/link';
import { Fragment, memo, type ReactNode, useState } from 'react';
import { Skeleton } from '@/components/ui/display';
import { cn } from '@/lib/cn';
import { formatAgo, PRIORITY, STATUS } from '@/lib/labels';
import { PROBLEM_STATUSES, type ProblemStatus, type ProblemSummary } from '@/lib/types';
import { type Edit, GLIDE, NewLine, Signal, titleOf, useSettled } from './parts';
import { IconPicker, Owner, OwnerPicker, PriorityPicker, PriorityPill, ProblemIcon, StatusPicker, StatusPill, TagList, TagsPicker, ValueButton } from './pickers';
import type { Sort, SortKey } from './view';

/** `short` : l'icône suffit, la place revient au titre. */
const COLUMNS: { label: string; Icon: Icon; width?: number; sort?: SortKey; short?: boolean }[] = [
  { label: 'Titre', Icon: TextAaIcon, sort: 'titre' },
  { label: 'Statut', Icon: CircleHalfIcon, width: 128, sort: 'statut' },
  { label: 'Priorité', Icon: FlagIcon, width: 108, sort: 'priorite' },
  { label: 'Responsable', Icon: UserIcon, width: 140 },
  { label: 'Étiquettes', Icon: TagIcon, width: 168 },
  { label: 'Solutions', Icon: LightbulbIcon, width: 56, short: true },
  { label: 'Messages', Icon: ChatCircleTextIcon, width: 60, short: true },
  { label: 'Mis à jour', Icon: ClockIcon, width: 118, sort: 'maj' },
];
const CELL = 'border-r border-b border-line p-0 last:border-r-0';

function Table({ sort, onSort, children }: { sort?: Sort; onSort?: (s: Sort) => void; children: ReactNode }) {
  return (
    // Bordures séparées : en mode fusionné, les filets ne suivraient ni l'en-tête collant ni les lignes qui glissent.
    <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
      <colgroup>{COLUMNS.map((c) => <col key={c.label} style={{ width: c.width }} />)}</colgroup>
      <thead>
        <tr>
          {COLUMNS.map(({ label, Icon, sort: key, short }) => {
            const on = !!key && sort?.key === key;
            const inner = (
              <>
                <Icon size={14} weight="fill" className="shrink-0 text-faint" />
                <span className={short ? 'sr-only' : 'truncate'}>{label}</span>
                {on && (sort.reverse ? <ArrowUpIcon size={12} weight="bold" className="shrink-0 text-blue" /> : <ArrowDownIcon size={12} weight="bold" className="shrink-0 text-blue" />)}
              </>
            );
            const box = cn('flex h-8 w-full items-center gap-1.5 px-2 text-[13px] font-[400] text-soft pointer-coarse:h-10', short && 'justify-end');
            return (
              <th key={label} scope="col" title={short ? label : undefined} aria-sort={on ? ((key === 'maj') !== sort.reverse ? 'descending' : 'ascending') : undefined} className={cn(CELL, 'sticky top-0 z-10 bg-paper text-left')}>
                {key && onSort ? (
                  <button type="button" onClick={() => onSort({ key, reverse: on && !sort.reverse })} className={cn(box, 'transition-colors duration-100 hover:bg-hover active:bg-active')}>{inner}</button>
                ) : (
                  <span className={box}>{inner}</span>
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

const VALUE = 'flex h-9 w-full rounded-none px-2';

/** Cellules d'une ligne : mémorisées, un changement de tri ne redessine que l'enveloppe qui glisse. */
const Cells = memo(function Cells({ p, onEdit }: { p: ProblemSummary; onEdit: Edit }) {
  const title = titleOf(p);
  return (
    <>
      <td className={CELL}>
        <div className="relative isolate flex h-9 items-center gap-1 pr-2 pl-1 pointer-coarse:h-10">
          <IconPicker value={p.icon} onChange={(icon) => onEdit(p.id, { icon })}>
            <ValueButton aria-label={`Changer l’icône de « ${title} »`} className="relative shrink-0 px-1 pointer-coarse:after:absolute pointer-coarse:after:inset-y-0 pointer-coarse:after:-right-2 pointer-coarse:after:-left-1"><ProblemIcon icon={p.icon} /></ValueButton>
          </IconPicker>
          <Link href={`/p/${p.id}`} title={title} className={cn('flex h-full min-w-0 flex-1 items-center gap-2 rounded-md', p.unread ? 'font-semibold' : 'font-[550]', !p.title && 'text-faint')}>
            <span className="truncate decoration-line-strong underline-offset-[3px] group-hover:underline">{title}</span>
            <Signal p={p} />
          </Link>
          {/* Posé sur la fin du titre, qui garde sa largeur. Même destination que lui : inutile de s'y arrêter au clavier. */}
          <Link
            href={`/p/${p.id}`}
            tabIndex={-1}
            aria-hidden
            className="absolute top-1.5 right-1.5 z-10 hidden h-6 items-center gap-1 rounded bg-paper px-1.5 text-xs font-[550] text-soft shadow-[inset_0_0_0_1px_var(--color-line-strong)] group-hover:inline-flex hover:bg-hover hover:text-ink"
          >
            <SidebarSimpleIcon size={14} weight="bold" /> Ouvrir
          </Link>
        </div>
      </td>
      <td className={CELL}>
        <StatusPicker value={p.status} onChange={(status) => onEdit(p.id, { status })}>
          <ValueButton className={VALUE} aria-label={`Statut : ${STATUS[p.status].label}`}><StatusPill value={p.status} /></ValueButton>
        </StatusPicker>
      </td>
      <td className={CELL}>
        <PriorityPicker value={p.priority} onChange={(priority) => onEdit(p.id, { priority })}>
          <ValueButton className={VALUE} aria-label={`Priorité : ${PRIORITY[p.priority].label}`}><PriorityPill value={p.priority} /></ValueButton>
        </PriorityPicker>
      </td>
      <td className={CELL}>
        <OwnerPicker value={p.ownerId} onChange={(ownerId) => onEdit(p.id, { ownerId })}>
          <ValueButton className={VALUE}><span className="sr-only">Responsable :</span><Owner id={p.ownerId} /></ValueButton>
        </OwnerPicker>
      </td>
      <td className={CELL}>
        <TagsPicker value={p.tags} onChange={(tags) => onEdit(p.id, { tags })}>
          <ValueButton className={cn(VALUE, 'overflow-hidden')} aria-label={`Étiquettes : ${p.tags.join(', ') || 'aucune'}`}>
            <TagList tags={p.tags} />
          </ValueButton>
        </TagsPicker>
      </td>
      <td className={cn(CELL, 'px-2 text-right tabular-nums', !p.solutionCount && 'text-faint')}>{p.solutionCount}</td>
      <td className={cn(CELL, 'px-2 text-right tabular-nums', !p.messageCount && 'text-faint')}>{p.messageCount}</td>
      <td className={cn(CELL, 'truncate px-2 text-soft')}>
        <time dateTime={new Date(p.updatedAt).toISOString()} title={new Date(p.updatedAt).toLocaleString('fr-FR')}>{formatAgo(p.updatedAt)}</time>
      </td>
    </>
  );
});

/** Problèmes par statut, dans l'ordre du parcours, sans les groupes vides. Sans regroupement : un seul groupe anonyme. */
function groupsOf(list: ProblemSummary[], grouped: boolean): { status: ProblemStatus | null; items: ProblemSummary[] }[] {
  if (!grouped) return [{ status: null, items: list }];
  return PROBLEM_STATUSES.map((status) => ({ status, items: list.filter((p) => p.status === status) })).filter((g) => g.items.length);
}

function useGroups(list: ProblemSummary[], grouped: boolean) {
  const [closed, setClosed] = useState<ProblemStatus[]>([]);
  const groups = groupsOf(list, grouped).map((g) => ({ ...g, open: !g.status || !closed.includes(g.status) }));
  return {
    groups,
    /** Change quand une ligne change de place : seul moment où il faut mesurer pour faire glisser. */
    order: groups.map((g) => `${g.status}:${g.open ? g.items.map((p) => p.id).join() : ''}`).join('|'),
    toggle: (s: ProblemStatus) => setClosed((c) => (c.includes(s) ? c.filter((x) => x !== s) : [...c, s])),
  };
}

const GroupToggle = ({ status, count, open, onToggle }: { status: ProblemStatus; count: number; open: boolean; onToggle: () => void }) => (
  <ValueButton onClick={onToggle} aria-expanded={open} className="gap-2 px-1.5 font-[400]">
    <CaretDownIcon size={12} weight="bold" className={cn('text-soft transition-transform duration-150', !open && '-rotate-90')} />
    <StatusPill value={status} />
    <span className="text-soft tabular-nums">{count}</span>
  </ValueButton>
);

interface ListProps {
  list: ProblemSummary[];
  grouped: boolean;
  onEdit: Edit;
}

export function ProblemTable({ list, grouped, onEdit, sort, onSort }: ListProps & { sort: Sort; onSort: (s: Sort) => void }) {
  const { groups, order, toggle } = useGroups(list, grouped);
  const settled = useSettled();
  const glide = { layout: 'position' as const, layoutDependency: order, transition: GLIDE, initial: settled.current ? { opacity: 0 } : false, animate: { opacity: 1 } };
  return (
    <Table sort={sort} onSort={onSort}>
      {/* Un seul tbody : une ligne qui change de groupe garde son identité, donc glisse au lieu de réapparaître. */}
      {groups.flatMap((g) => [
        g.status && (
          <motion.tr key={g.status} {...glide}>
            <th colSpan={COLUMNS.length} scope="colgroup" className="border-b border-line px-0 pt-5 pb-1.5 text-left">
              <GroupToggle status={g.status} count={g.items.length} open={g.open} onToggle={() => toggle(g.status!)} />
            </th>
          </motion.tr>
        ),
        ...(g.open ? g.items : []).map((p) => (
          <motion.tr key={p.id} {...glide} className="group hover:bg-side">
            <Cells p={p} onEdit={onEdit} />
          </motion.tr>
        )),
      ])}
      <motion.tr key="nouveau" {...glide} initial={false}>
        <td colSpan={COLUMNS.length} className="border-b border-line p-0"><NewLine className="w-full rounded-none" /></td>
      </motion.tr>
    </Table>
  );
}

/** Écran étroit : une ligne par problème, titre puis propriétés. */
export function ProblemList({ list, grouped, onEdit }: ListProps) {
  const { groups, order, toggle } = useGroups(list, grouped);
  const settled = useSettled();
  const glide = { layout: 'position' as const, layoutDependency: order, transition: GLIDE, initial: settled.current ? { opacity: 0 } : false, animate: { opacity: 1 } };
  return (
    <div>
      {groups.map((g) => (
        <Fragment key={g.status ?? 'tous'}>
          {g.status && <div className="border-b border-line pt-4 pb-1.5"><GroupToggle status={g.status} count={g.items.length} open={g.open} onToggle={() => toggle(g.status!)} /></div>}
          <ul>
            {(g.open ? g.items : []).map((p) => (
              <motion.li key={p.id} {...glide} className="relative flex gap-2.5 border-b border-line py-2.5 active:bg-side">
                <ProblemIcon icon={p.icon} size={18} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Link href={`/p/${p.id}`} className={cn('min-w-0 truncate text-[15px] after:absolute after:inset-0', p.unread ? 'font-semibold' : 'font-[550]', !p.title && 'text-faint')}>{titleOf(p)}</Link>
                    <Signal p={p} />
                    <span className="ml-auto shrink-0 text-xs text-faint">{formatAgo(p.updatedAt)}</span>
                  </div>
                  {/* Au doigt, le statut fait 40 px de haut : les marges négatives gardent la hauteur de la ligne. */}
                  <div className="mt-0.5 -ml-1.5 flex items-center gap-1 overflow-hidden pointer-coarse:-mt-1 pointer-coarse:-mb-1.5">
                    <span className="relative z-10 shrink-0"><StatusPicker value={p.status} onChange={(status) => onEdit(p.id, { status })} /></span>
                    <PriorityPill value={p.priority} />
                    <TagList tags={p.tags} />
                  </div>
                </div>
              </motion.li>
            ))}
          </ul>
        </Fragment>
      ))}
      <NewLine className="h-11 w-full" />
    </div>
  );
}

/* ---------- Chargement ---------- */

const WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-3/4', 'w-1/3', 'w-3/5', 'w-1/2', 'w-2/5'];

export const TableSkeleton = () => (
  <Table>
    {WIDTHS.map((w, i) => (
      <tr key={i}>
        <td className={CELL}><div className="flex h-9 items-center gap-2 px-2 pointer-coarse:h-10"><Skeleton className="size-4" /><Skeleton className={cn('h-3.5', w)} /></div></td>
        {['h-5 w-20 rounded-full', 'h-5 w-16', 'h-4 w-24', 'h-5 w-28', 'ml-auto h-3.5 w-4', 'ml-auto h-3.5 w-4', 'h-3.5 w-16'].map((c, j) => (
          <td key={j} className={cn(CELL, 'px-2')}><Skeleton className={c} /></td>
        ))}
      </tr>
    ))}
  </Table>
);

export const ListSkeleton = () => (
  <div>
    {WIDTHS.map((w, i) => (
      <div key={i} className="flex gap-2.5 border-b border-line py-2.5">
        <Skeleton className="size-5" />
        <div className="flex-1"><Skeleton className={cn('my-1 h-3.5', w)} /><Skeleton className="mt-2.5 h-5 w-36" /></div>
      </div>
    ))}
  </div>
);
