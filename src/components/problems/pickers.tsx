'use client';

import { FileTextIcon, XIcon } from '@phosphor-icons/react';
import { type ComponentProps, type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { ActorAvatar, Pill } from '@/components/ui/display';
import { Menu, MenuItem, Popover } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDirectory, useProblems } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { fold } from '@/lib/fold';
import { PRIORITY, STATUS, tagColor } from '@/lib/labels';
import { PRIORITIES, PROBLEM_STATUSES, type Priority, type ProblemStatus } from '@/lib/types';
import { Combo } from './combo';
import { type EmojiGroup, EMOJIS } from './emojis';
import { mergeTags } from './view';

/* ---------- Valeurs ---------- */

export const StatusPill = ({ value }: { value: ProblemStatus }) => <Pill dot color={STATUS[value].color}>{STATUS[value].label}</Pill>;
export const PriorityPill = ({ value }: { value: Priority }) => <Pill color={PRIORITY[value].color}>{PRIORITY[value].label}</Pill>;
export const TagPill = ({ value, className }: { value: string; className?: string }) => <Pill color={tagColor(value)} className={className}>{value}</Pill>;

/** Étiquettes sur une seule ligne : les deux premières, raccourcies au besoin, puis le nombre des autres. */
export const TagList = ({ tags }: { tags: string[] }) => (
  <>
    {tags.slice(0, 2).map((t) => <TagPill key={t} value={t} className="min-w-0 shrink" />)}
    {tags.length > 2 && <span className="shrink-0 pl-0.5 text-xs text-soft">+{tags.length - 2}</span>}
  </>
);

export function Owner({ id, size = 18 }: { id: string | null; size?: number }) {
  const { name } = useDirectory();
  if (!id) return <span className="text-faint">Personne</span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <ActorAvatar kind="user" id={id} size={size} />
      <span className="truncate">{name(id)}</span>
    </span>
  );
}

/** Emoji de la page, ou icône de document quand elle n'en a pas. */
export const ProblemIcon = ({ icon, size = 16 }: { icon: string; size?: number }) => (
  <span aria-hidden style={{ width: size * 1.2, height: size * 1.2, fontSize: size }} className="inline-flex shrink-0 items-center justify-center leading-none">
    {icon || <FileTextIcon size={Math.round(size * 0.55) * 2} weight="fill" className="text-faint" />}
  </span>
);

/** Valeur cliquable, façon propriété Notion : aplat au survol, reste marquée tant que son menu est ouvert. */
export const ValueButton = ({ className, ...p }: ComponentProps<'button'>) => (
  <button
    type="button"
    className={cn(
      'inline-flex min-h-7 max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-left text-sm transition-colors duration-100 hover:bg-hover active:bg-active data-[state=open]:bg-hover pointer-coarse:min-h-10',
      className,
    )}
    {...p}
  />
);

/* ---------- Statut, priorité ---------- */

export const StatusPicker = ({ value, onChange, children }: { value: ProblemStatus; onChange: (v: ProblemStatus) => void; children?: ReactNode }) => (
  <Menu trigger={children ?? <ValueButton aria-label={`Statut : ${STATUS[value].label}`}><StatusPill value={value} /></ValueButton>}>
    {PROBLEM_STATUSES.map((s) => (
      <MenuItem key={s} checked={s === value} onSelect={() => s !== value && onChange(s)}><StatusPill value={s} /></MenuItem>
    ))}
  </Menu>
);

export const PriorityPicker = ({ value, onChange, children }: { value: Priority; onChange: (v: Priority) => void; children?: ReactNode }) => (
  <Menu trigger={children ?? <ValueButton aria-label={`Priorité : ${PRIORITY[value].label}`}><PriorityPill value={value} /></ValueButton>}>
    {PRIORITIES.map((s) => (
      <MenuItem key={s} checked={s === value} onSelect={() => s !== value && onChange(s)}><PriorityPill value={s} /></MenuItem>
    ))}
  </Menu>
);

/* ---------- Responsable ---------- */

export function OwnerPicker({ value, onChange, children }: { value: string | null; onChange: (v: string | null) => void; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { users, name } = useDirectory();
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      className="w-60"
      trigger={children ?? <ValueButton aria-label={`Responsable : ${value ? name(value) : 'personne'}`}><Owner id={value} /></ValueButton>}
    >
      <Combo
        placeholder="Chercher une personne"
        options={[
          ...users
            .filter((u) => u.status === 'active' || u.id === value)
            .map((u) => ({ id: u.id, label: u.name || u.email, node: <Owner id={u.id} />, checked: u.id === value })),
          { id: '', label: 'Personne', node: <Owner id={null} />, checked: !value },
        ]}
        onPick={(id) => {
          setOpen(false);
          if ((id || null) !== value) onChange(id || null);
        }}
      />
    </Popover>
  );
}

/* ---------- Étiquettes ---------- */

/** Étiquettes déjà utilisées dans tous les problèmes, par ordre alphabétique. */
export function useAllTags() {
  const { data } = useProblems();
  return useMemo(() => [...new Set((data ?? []).flatMap((p) => p.tags))].sort((a, b) => a.localeCompare(b, 'fr')), [data]);
}

function TagsCombo({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const known = useAllTags();
  const all = [...known, ...value.filter((t) => !known.includes(t))];
  const add = (t: string) => (value.length < 12 ? onChange([...value, t]) : toast.error('12 étiquettes au maximum. Retirez-en une d’abord.'));
  return (
    <Combo
      placeholder="Chercher ou créer"
      options={all.map((t) => ({ id: t, label: t, node: <TagPill value={t} />, checked: value.includes(t) }))}
      onPick={(t) => (value.includes(t) ? onChange(value.filter((x) => x !== t)) : add(t))}
      onCreate={add}
      onBackspace={() => value.length && onChange(value.slice(0, -1))}
      before={value.map((t) => (
        <span key={t} className="flex max-w-full items-center">
          <TagPill value={t} />
          {/* Hors de la tabulation : le champ garde le focus, retour arrière retire la dernière au clavier. */}
          <button type="button" tabIndex={-1} aria-label={`Retirer ${t}`} onClick={() => onChange(value.filter((x) => x !== t))} className="inline-flex size-5 shrink-0 items-center justify-center rounded text-soft hover:bg-hover hover:text-ink pointer-coarse:size-8">
            <XIcon size={12} weight="bold" />
          </button>
        </span>
      ))}
    />
  );
}

/** Reste ouvert après un choix : tout est enregistré à la fermeture, sinon la ligne triée ou filtrée partirait avec le sélecteur. */
export function TagsPicker({ value, onChange, children }: { value: string[]; onChange: (v: string[]) => void; children?: ReactNode }) {
  const [draft, setDraft] = useState<{ base: string[]; tags: string[] } | null>(null);
  const tags = draft ? mergeTags(draft.base, draft.tags, value) : value;
  const save = () => {
    if (tags.length !== value.length || tags.some((t) => !value.includes(t))) onChange(tags);
  };
  const latest = useRef(save);
  useEffect(() => void (latest.current = save));
  // Page quittée ou ligne disparue avant la fermeture.
  useEffect(() => () => latest.current(), []);
  return (
    <Popover
      className="w-64"
      onOpenChange={(open) => {
        if (open) return;
        save();
        setDraft(null);
      }}
      trigger={
        children ?? (
          <ValueButton aria-label={`Étiquettes : ${tags.join(', ') || 'aucune'}`} className="flex-wrap py-1">
            {tags.length ? tags.map((t) => <TagPill key={t} value={t} />) : <span className="text-faint">Aucune</span>}
          </ValueButton>
        )
      }
    >
      <TagsCombo value={tags} onChange={(next) => setDraft({ base: value, tags: next })} />
    </Popover>
  );
}

/* ---------- Icône ---------- */

const COLS = 8;

/** Grille d'emojis avec recherche, à mettre dans un `Popover` de 312 px. Le focus reste dans le champ, les flèches déplacent la sélection. */
export function EmojiGrid({ value = '', onPick, groups: all = EMOJIS, label = 'Chercher une icône' }: { value?: string; onPick: (v: string) => void; groups?: EmojiGroup[]; label?: string }) {
  const id = useId();
  const [q, setQ] = useState('');
  const [[row, col], setAt] = useState([0, 0]);
  const grid = useRef<HTMLDivElement>(null);

  const words = fold(q).split(/\s+/).filter(Boolean);
  const groups = all.filter((g) => !g.shortcut || !words.length).map((g) => ({ group: g.group, items: g.items.filter((e) => words.every((w) => fold(`${g.group} ${e.words}`).includes(w))) })).filter((g) => g.items.length);
  // Une ligne ne mélange pas deux groupes : les flèches suivent ce que l'on voit.
  const rows = groups.flatMap((g) => Array.from({ length: Math.ceil(g.items.length / COLS) }, (_, i) => ({ group: i ? '' : g.group, items: g.items.slice(i * COLS, (i + 1) * COLS) })));
  const c = Math.min(col, (rows[row]?.items.length ?? 1) - 1);

  useEffect(() => void grid.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }), [row, c]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || !rows.length) return;
    const last = rows[row].items.length - 1;
    const to = {
      ArrowDown: [Math.min(row + 1, rows.length - 1), c],
      ArrowUp: [Math.max(row - 1, 0), c],
      ArrowRight: c < last ? [row, c + 1] : row < rows.length - 1 ? [row + 1, 0] : [row, c],
      ArrowLeft: c ? [row, c - 1] : row ? [row - 1, COLS - 1] : [row, c],
    }[e.key];
    if (to) {
      e.preventDefault();
      setAt(to as [number, number]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onPick(rows[row].items[c].char);
    }
  };

  return (
    <div className="flex max-h-[calc(var(--radix-popover-content-available-height)-8px)] flex-col">
      <div className="-mx-1 -mt-1 flex items-center gap-2 rounded-t-lg border-b border-line bg-side py-1.5 pr-1.5 pl-2.5">
        <input
          role="combobox"
          aria-expanded
          aria-controls={id}
          aria-activedescendant={rows.length ? `${id}-${row}-${c}` : undefined}
          aria-label={label}
          placeholder={label}
          value={q}
          onChange={(e) => (setQ(e.target.value), setAt([0, 0]))}
          onKeyDown={onKeyDown}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm placeholder:text-faint pointer-coarse:h-9 pointer-coarse:text-base"
        />
        {value && <Button size="sm" variant="ghost" onClick={() => onPick('')}>Retirer</Button>}
      </div>
      <div ref={grid} id={id} role="grid" aria-label={label} className="h-64 min-h-0 overflow-y-auto pb-1">
        {rows.map((r, i) => (
          <div key={i} role="presentation">
            {r.group && <p className="px-1.5 pt-2.5 pb-1 text-xs font-[550] text-faint">{r.group}</p>}
            <div role="row" className="grid grid-cols-8">
              {r.items.map((e, j) => (
                <div
                  key={e.char}
                  id={`${id}-${i}-${j}`}
                  role="gridcell"
                  aria-label={e.words}
                  aria-selected={i === row && j === c}
                  title={e.words.split(' ')[0]}
                  onMouseMove={() => (i !== row || j !== c) && setAt([i, j])}
                  onMouseDown={(ev) => ev.preventDefault()}
                  onClick={() => onPick(e.char)}
                  className={cn('flex h-9 cursor-pointer items-center justify-center rounded-md text-[22px] leading-none select-none aria-selected:bg-hover pointer-coarse:h-10', e.char === value && 'bg-blue-wash aria-selected:bg-blue-wash')}
                >
                  {e.char}
                </div>
              ))}
            </div>
          </div>
        ))}
        {!rows.length && <p className="px-2 py-3 text-sm text-soft">Aucun résultat.</p>}
      </div>
    </div>
  );
}

export function IconPicker({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} trigger={children} className="w-[312px]">
      <EmojiGrid
        value={value}
        onPick={(v) => {
          setOpen(false);
          if (v !== value) onChange(v);
        }}
      />
    </Popover>
  );
}
