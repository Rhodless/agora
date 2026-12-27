'use client';

import {
  ArchiveIcon,
  ArrowsDownUpIcon,
  CaretDownIcon,
  DotsThreeIcon,
  FunnelSimpleIcon,
  KanbanIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  RowsIcon,
  TableIcon,
  XIcon,
} from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useFormatter } from 'use-intl';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { Button, IconButton } from '@/components/ui/controls';
import { Menu, MenuItem, MenuLabel, MenuSeparator, Popover } from '@/components/ui/overlay';
import { useDirectory } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useLabels, useT } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import { PRIORITIES, PROBLEM_STATUSES } from '@/lib/types';
import { ArchivedProblems } from './archive';
import { Combo, type Option } from './combo';
import { Owner, PriorityPill, StatusPill, TagPill, useAllTags } from './pickers';
import { FILTER_KEYS, type FilterKey, type Filters, NOBODY, SORT_KEYS, type Sort } from './view';

export type View = 'table' | 'board';

const VIEWS = [
  { id: 'table', Icon: TableIcon },
  { id: 'board', Icon: KanbanIcon },
] as const;

/** Values offered by each filter. An active value that no longer exists stays listed, so that it can be removed. */
function useFilterOptions(filters: Filters): Record<FilterKey, Option[]> {
  const { users, name } = useDirectory();
  const tags = useAllTags();
  const t = useT('problems');
  const nobody = useT('common')('nobody');
  const labels = useLabels();
  const option = (key: FilterKey, id: string, label: string, node: Option['node']): Option => ({
    id,
    label,
    node,
    group: t(`filters.${key}.name`),
    checked: (filters[key] as string[]).includes(id),
  });
  const people = [
    ...users.map((u) => u.id),
    ...filters.owner.filter((id) => id !== NOBODY && !users.some((u) => u.id === id)),
  ];
  return {
    status: PROBLEM_STATUSES.map((s) => option('status', s, labels.status(s), <StatusPill value={s} />)),
    priority: PRIORITIES.map((s) => option('priority', s, labels.priority(s), <PriorityPill value={s} />)),
    owner: [
      ...people.map((id) => option('owner', id, name(id), <Owner id={id} />)),
      option('owner', NOBODY, nobody, <Owner id={null} />),
    ],
    tag: [...new Set([...tags, ...filters.tag])].map((tag) => option('tag', tag, tag, <TagPill value={tag} />)),
  };
}

interface ToolbarProps {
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

export function ProblemsToolbar({
  view,
  onView,
  grouped,
  onGrouped,
  filters,
  onFilter,
  sort,
  onSort,
  q,
  onQ,
  onClear,
}: ToolbarProps) {
  const t = useT('problems');
  const format = useFormatter();
  const { create, pending } = useNewProblem();
  const options = useFilterOptions(filters);
  // An emptied filter keeps its chip while its menu is open: another value can be picked there.
  const [openKey, setOpenKey] = useState<FilterKey | null>(null);
  const active = FILTER_KEYS.filter((k) => filters[k].length);
  const chips = FILTER_KEYS.filter((k) => filters[k].length || k === openKey);
  const [archive, setArchive] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const chipCount = useRef(chips.length);
  useEffect(() => {
    // The chip that had focus is gone: focus returns to the Filter button.
    if (chips.length < chipCount.current && document.activeElement === document.body) filterButton.current?.focus();
    chipCount.current = chips.length;
  }, [chips.length]);
  const flip = (key: FilterKey, id: string) => {
    const values = filters[key] as string[];
    onFilter(key, values.includes(id) ? values.filter((v) => v !== id) : [...values, id]);
  };

  return (
    <>
      {/* On a phone the open search takes the whole line, and the other controls come back with its cross. */}
      <div className="group/bar flex flex-wrap items-center gap-y-1 border-b border-line pb-1">
        <div role="group" aria-label={t('view.label')} className="flex max-sm:group-has-[input]/bar:hidden">
          {VIEWS.map(({ id, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => onView(id)}
              className={cn(
                'relative flex h-8 items-center gap-1.5 rounded-md px-2 text-sm transition-colors duration-100 hover:bg-hover active:bg-active pointer-coarse:h-10',
                view === id
                  ? 'font-[550] text-ink after:absolute after:inset-x-1 after:-bottom-[5px] after:h-0.5 after:bg-ink'
                  : 'text-soft',
              )}
            >
              <Icon size={16} weight="fill" className={cn('max-sm:hidden', view === id ? 'text-ink' : 'text-faint')} />
              {t(`view.${id}`)}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-0.5 pointer-coarse:gap-1.25 max-sm:has-[input]:w-full max-sm:has-[input]:[&>:not(:has(input))]:hidden">
          <Popover
            align="end"
            className="w-64"
            trigger={
              <IconButton
                ref={filterButton}
                label={t('filter')}
                className={cn(active.length && 'text-blue hover:text-blue')}
              >
                <FunnelSimpleIcon size={16} weight="bold" />
              </IconButton>
            }
          >
            {/* One list for the four filters: type "urgent" or a name without choosing the property first. */}
            <Combo
              placeholder={t('filterBy')}
              options={FILTER_KEYS.flatMap((k) =>
                options[k].map((o) => ({ ...o, id: `${k}:${o.id}`, label: `${o.group} ${o.label}` })),
              )}
              onPick={(id) => {
                const i = id.indexOf(':');
                flip(id.slice(0, i) as FilterKey, id.slice(i + 1));
              }}
            />
          </Popover>

          <Menu
            align="end"
            trigger={
              <IconButton
                label={t('sort')}
                className={cn((sort.key !== 'updated' || sort.reverse) && 'text-blue hover:text-blue')}
              >
                <ArrowsDownUpIcon size={16} weight="bold" />
              </IconButton>
            }
          >
            <MenuLabel>{t('sortBy')}</MenuLabel>
            {SORT_KEYS.map((key) => (
              <MenuItem key={key} checked={sort.key === key} onSelect={() => onSort({ key, reverse: false })}>
                {t(`sorts.${key}.name`)}
              </MenuItem>
            ))}
            <MenuSeparator />
            {[false, true].map((reverse) => (
              <MenuItem
                key={String(reverse)}
                checked={sort.reverse === reverse}
                onSelect={() => onSort({ key: sort.key, reverse })}
              >
                {t(`sorts.${sort.key}.${reverse ? 'reverse' : 'natural'}`)}
              </MenuItem>
            ))}
          </Menu>

          <Menu
            align="end"
            trigger={
              <IconButton label={t('more')}>
                <DotsThreeIcon size={18} weight="bold" />
              </IconButton>
            }
          >
            {view === 'table' && (
              <MenuItem
                icon={<RowsIcon size={16} weight="bold" />}
                checked={grouped}
                onSelect={() => onGrouped(!grouped)}
              >
                {t('groupByStatus')}
              </MenuItem>
            )}
            <MenuItem icon={<ArchiveIcon size={16} weight="fill" />} onSelect={() => setArchive(true)}>
              {t('archived.title')}
            </MenuItem>
          </Menu>
          <Search q={q} onQ={onQ} />
          <Button
            variant="primary"
            size="sm"
            className="ml-1.5 pointer-coarse:ml-0"
            loading={pending}
            onClick={() => create()}
          >
            <PlusIcon size={14} weight="bold" className="max-sm:hidden" />
            {t('new')}
          </Button>
        </div>
      </div>

      <ArchivedProblems open={archive} onOpenChange={setArchive} />
      {chips.length > 0 && (
        <div className="flex animate-fade flex-wrap items-center gap-1.5 pt-2.5">
          {chips.map((k) => (
            <span
              key={k}
              className="flex h-7 max-w-full items-center rounded-full bg-blue-wash text-[13px] text-blue-ink pointer-coarse:h-10"
            >
              <Popover
                open={openKey === k}
                onOpenChange={(open) => setOpenKey((was) => (open ? k : was === k ? null : was))}
                className="w-60"
                trigger={
                  <button
                    type="button"
                    className="flex h-full min-w-0 items-center gap-1 rounded-l-full pr-1 pl-3 hover:bg-[#d5e7f8] data-[state=open]:bg-[#d5e7f8]"
                  >
                    <span className="truncate">
                      {filters[k].length
                        ? t('property', {
                            name: t(`filters.${k}.name`),
                            value: format.list(
                              options[k].filter((o) => o.checked).map((o) => o.label),
                              { type: 'unit' },
                            ),
                          })
                        : t(`filters.${k}.name`)}
                    </span>
                    <CaretDownIcon size={12} weight="bold" className="shrink-0" />
                  </button>
                }
              >
                <Combo
                  placeholder={t(`filters.${k}.search`)}
                  options={options[k].map((o) => ({ ...o, group: undefined }))}
                  onPick={(id) => flip(k, id)}
                />
              </Popover>
              <button
                type="button"
                aria-label={t(`filters.${k}.remove`)}
                onClick={() => onFilter(k, [])}
                className="flex h-full items-center rounded-r-full pr-2.5 pl-1.5 hover:bg-[#d5e7f8] pointer-coarse:px-3.5"
              >
                <XIcon size={12} weight="bold" />
              </button>
            </span>
          ))}
          <Button size="sm" variant="ghost" className="font-[400] text-soft" onClick={onClear}>
            {t('clearFilters')}
          </Button>
        </div>
      )}
    </>
  );
}

function Search({ q, onQ }: { q: string; onQ: (q: string) => void }) {
  const t = useT('problems');
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const shown = open || !!q;
  const close = () => {
    onQ('');
    setOpen(false);
    // The button comes back on the next render.
    requestAnimationFrame(() => button.current?.focus());
  };
  if (!shown)
    return (
      <IconButton ref={button} label={t('search.open')} onClick={() => setOpen(true)}>
        <MagnifyingGlassIcon size={16} weight="bold" />
      </IconButton>
    );
  return (
    <motion.div
      initial={{ width: 28 }}
      animate={{ width: 176 }}
      transition={{ duration: 0.2 }}
      className="flex h-7 items-center overflow-hidden rounded-md bg-hover pl-2 max-sm:w-full! pointer-coarse:h-10"
    >
      {/* On touch, the magnifier gives its room to 16 px text and a wider cross. */}
      <MagnifyingGlassIcon size={14} weight="bold" className="shrink-0 text-soft pointer-coarse:hidden" />
      <input
        autoFocus={open}
        aria-label={t('search.label')}
        placeholder={t('search.placeholder')}
        value={q}
        onChange={(e) => onQ(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && !isComposing(e) && close()}
        onBlur={() => !q && setOpen(false)}
        className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-sm placeholder:text-faint pointer-coarse:px-0 pointer-coarse:text-base"
      />
      <button
        type="button"
        aria-label={t('search.clear')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={close}
        className="flex size-7 shrink-0 items-center justify-center text-soft hover:text-ink pointer-coarse:size-10"
      >
        <XIcon size={12} weight="bold" />
      </button>
    </motion.div>
  );
}
