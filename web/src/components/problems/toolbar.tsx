'use client';

import { ArrowsDownUpIcon, CaretDownIcon, FunnelSimpleIcon, KanbanIcon, MagnifyingGlassIcon, PlusIcon, RowsIcon, TableIcon, XIcon } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { Button, IconButton } from '@/components/ui/controls';
import { Menu, MenuItem, MenuLabel, MenuSeparator, Popover } from '@/components/ui/overlay';
import { useDirectory } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { PRIORITY, STATUS } from '@/lib/labels';
import { PRIORITIES, PROBLEM_STATUSES } from '@/lib/types';
import { Combo, type Option } from './combo';
import { Owner, PriorityPill, StatusPill, TagPill, useAllTags } from './pickers';
import { FILTER_KEYS, type FilterKey, type Filters, NOBODY, SORT_KEYS, type Sort, type SortKey } from './view';

export type View = 'tableau' | 'colonnes';

const FILTER_LABEL: Record<FilterKey, string> = { statut: 'Statut', priorite: 'Priorité', responsable: 'Responsable', etiquette: 'Étiquette' };
/** Libellé du tri, puis de ses deux sens : le sens naturel d'abord. */
const SORT_LABEL: Record<SortKey, [string, string, string]> = {
  maj: ['Mise à jour', 'Les plus récents d’abord', 'Les plus anciens d’abord'],
  creation: ['Création', 'Les plus récents d’abord', 'Les plus anciens d’abord'],
  priorite: ['Priorité', 'Les plus urgents d’abord', 'Les moins urgents d’abord'],
  titre: ['Titre', 'De A à Z', 'De Z à A'],
  statut: ['Statut', 'Les ouverts d’abord', 'Les clos d’abord'],
};

const VIEWS = [
  { id: 'tableau', label: 'Tableau', Icon: TableIcon },
  { id: 'colonnes', label: 'Colonnes', Icon: KanbanIcon },
] as const;

/** Valeurs proposées par chaque filtre. Une valeur active qui n'existe plus reste listée, pour pouvoir la retirer. */
function useFilterOptions(filters: Filters): Record<FilterKey, Option[]> {
  const { users, name } = useDirectory();
  const tags = useAllTags();
  const option = (key: FilterKey, id: string, label: string, node: Option['node']): Option => ({
    id, label, node, group: FILTER_LABEL[key], checked: (filters[key] as string[]).includes(id),
  });
  const people = [...users.map((u) => u.id), ...filters.responsable.filter((id) => id !== NOBODY && !users.some((u) => u.id === id))];
  return {
    statut: PROBLEM_STATUSES.map((s) => option('statut', s, STATUS[s].label, <StatusPill value={s} />)),
    priorite: PRIORITIES.map((s) => option('priorite', s, PRIORITY[s].label, <PriorityPill value={s} />)),
    responsable: [...people.map((id) => option('responsable', id, name(id), <Owner id={id} />)), option('responsable', NOBODY, 'Personne', <Owner id={null} />)],
    etiquette: [...new Set([...tags, ...filters.etiquette])].map((t) => option('etiquette', t, t, <TagPill value={t} />)),
  };
}

export interface ToolbarProps {
  view: View;
  onView: (v: View) => void;
  grouped: boolean;
  onGrouped: (g: boolean) => void;
  filters: Filters;
  onFilter: (key: FilterKey, values: string[]) => void;
  sort: Sort;
  onSort: (s: Sort) => void;
  q: string;
  onQ: (q: string) => void;
  onClear: () => void;
}

export function Toolbar({ view, onView, grouped, onGrouped, filters, onFilter, sort, onSort, q, onQ, onClear }: ToolbarProps) {
  const { create, pending } = useNewProblem();
  const options = useFilterOptions(filters);
  // Un filtre vidé garde sa pastille tant que son menu est ouvert : on peut y choisir une autre valeur.
  const [openKey, setOpenKey] = useState<FilterKey | null>(null);
  const active = FILTER_KEYS.filter((k) => filters[k].length);
  const chips = FILTER_KEYS.filter((k) => filters[k].length || k === openKey);
  const filterButton = useRef<HTMLButtonElement>(null);
  const chipCount = useRef(chips.length);
  useEffect(() => {
    // La pastille qui portait le focus a disparu : il revient au bouton « Filtrer ».
    if (chips.length < chipCount.current && document.activeElement === document.body) filterButton.current?.focus();
    chipCount.current = chips.length;
  }, [chips.length]);
  const flip = (key: FilterKey, id: string) => {
    const values = filters[key] as string[];
    onFilter(key, values.includes(id) ? values.filter((v) => v !== id) : [...values, id]);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-y-1 border-b border-line pb-1">
        <div role="group" aria-label="Vue" className="flex">
          {VIEWS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => onView(id)}
              className={cn(
                'relative flex h-8 items-center gap-1.5 rounded-md px-2 text-sm transition-colors duration-100 hover:bg-hover active:bg-active pointer-coarse:h-10',
                view === id ? 'font-[550] text-ink after:absolute after:inset-x-1 after:-bottom-[5px] after:h-0.5 after:bg-ink' : 'text-soft',
              )}
            >
              <Icon size={16} weight="fill" className={cn('max-sm:hidden', view === id ? 'text-ink' : 'text-faint')} />
              {label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-0.5 pointer-coarse:gap-1.25">
          <Popover align="end" className="w-64" trigger={<IconButton ref={filterButton} label="Filtrer" className={cn(active.length && 'text-blue hover:text-blue')}><FunnelSimpleIcon size={16} weight="bold" /></IconButton>}>
            {/* Une seule liste pour les quatre filtres : on tape « urgente » ou un prénom sans choisir d'abord la propriété. */}
            <Combo
              placeholder="Filtrer par…"
              options={FILTER_KEYS.flatMap((k) => options[k].map((o) => ({ ...o, id: `${k}:${o.id}`, label: `${FILTER_LABEL[k]} ${o.label}` })))}
              onPick={(id) => {
                const i = id.indexOf(':');
                flip(id.slice(0, i) as FilterKey, id.slice(i + 1));
              }}
            />
          </Popover>

          <Menu
            align="end"
            trigger={<IconButton label="Trier" className={cn((sort.key !== 'maj' || sort.reverse) && 'text-blue hover:text-blue')}><ArrowsDownUpIcon size={16} weight="bold" /></IconButton>}
          >
            <MenuLabel>Trier par</MenuLabel>
            {SORT_KEYS.map((key) => <MenuItem key={key} checked={sort.key === key} onSelect={() => onSort({ key, reverse: false })}>{SORT_LABEL[key][0]}</MenuItem>)}
            <MenuSeparator />
            {[false, true].map((reverse) => (
              <MenuItem key={String(reverse)} checked={sort.reverse === reverse} onSelect={() => onSort({ key: sort.key, reverse })}>{SORT_LABEL[sort.key][reverse ? 2 : 1]}</MenuItem>
            ))}
          </Menu>

          {view === 'tableau' && (
            <IconButton label={grouped ? 'Ne plus grouper par statut' : 'Grouper par statut'} active={grouped} onClick={() => onGrouped(!grouped)}><RowsIcon size={16} weight="bold" /></IconButton>
          )}
          <Search q={q} onQ={onQ} />
          <Button variant="primary" size="sm" className="ml-1.5 pointer-coarse:ml-0" loading={pending} onClick={() => create()}><PlusIcon size={14} weight="bold" className="max-sm:hidden" />Nouveau</Button>
        </div>
      </div>

      {chips.length > 0 && (
        <div className="flex animate-fade flex-wrap items-center gap-1.5 pt-2.5">
          {chips.map((k) => (
            <span key={k} className="flex h-7 max-w-full items-center rounded-full bg-blue-wash text-[13px] text-blue-ink pointer-coarse:h-10">
              <Popover
                open={openKey === k}
                onOpenChange={(open) => setOpenKey((was) => (open ? k : was === k ? null : was))}
                className="w-60"
                trigger={
                  <button type="button" className="flex h-full min-w-0 items-center gap-1 rounded-l-full pr-1 pl-3 hover:bg-[#d5e7f8] data-[state=open]:bg-[#d5e7f8]">
                    <span className="truncate">{FILTER_LABEL[k]}{filters[k].length > 0 && ` : ${options[k].filter((o) => o.checked).map((o) => o.label).join(', ')}`}</span>
                    <CaretDownIcon size={12} weight="bold" className="shrink-0" />
                  </button>
                }
              >
                <Combo placeholder={`Chercher : ${FILTER_LABEL[k].toLowerCase()}`} options={options[k].map((o) => ({ ...o, group: undefined }))} onPick={(id) => flip(k, id)} />
              </Popover>
              <button type="button" aria-label={`Retirer le filtre ${FILTER_LABEL[k].toLowerCase()}`} onClick={() => onFilter(k, [])} className="flex h-full items-center rounded-r-full pr-2.5 pl-1.5 hover:bg-[#d5e7f8] pointer-coarse:px-3.5">
                <XIcon size={12} weight="bold" />
              </button>
            </span>
          ))}
          <Button size="sm" variant="ghost" className="font-[400] text-soft" onClick={onClear}>Effacer les filtres</Button>
        </div>
      )}
    </>
  );
}

function Search({ q, onQ }: { q: string; onQ: (q: string) => void }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const shown = open || !!q;
  const close = () => {
    onQ('');
    setOpen(false);
    // Le bouton revient au rendu suivant.
    requestAnimationFrame(() => button.current?.focus());
  };
  if (!shown) return <IconButton ref={button} label="Rechercher" onClick={() => setOpen(true)}><MagnifyingGlassIcon size={16} weight="bold" /></IconButton>;
  return (
    <motion.div initial={{ width: 28 }} animate={{ width: 176 }} transition={{ duration: 0.2 }} className="flex h-7 items-center overflow-hidden rounded-md bg-hover pl-2 pointer-coarse:h-10">
      {/* Au doigt, la loupe laisse sa place au texte en 16 px et à une croix plus large. */}
      <MagnifyingGlassIcon size={14} weight="bold" className="shrink-0 text-soft pointer-coarse:hidden" />
      <input
        autoFocus={open}
        aria-label="Rechercher dans les problèmes"
        placeholder="Titre ou étiquette"
        value={q}
        onChange={(e) => onQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && close()}
        onBlur={() => !q && setOpen(false)}
        className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-sm placeholder:text-faint pointer-coarse:px-0 pointer-coarse:text-base"
      />
      <button type="button" aria-label="Effacer la recherche" onMouseDown={(e) => e.preventDefault()} onClick={close} className="flex size-7 shrink-0 items-center justify-center text-soft hover:text-ink pointer-coarse:size-10">
        <XIcon size={12} weight="bold" />
      </button>
    </motion.div>
  );
}
