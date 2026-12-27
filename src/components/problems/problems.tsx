'use client';

import { ListChecksIcon } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { TopBar } from '@/components/shell/topbar';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { Button, Input } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';
import { useProblems } from '@/lib/client/api';
import { BoardSkeleton, ProblemBoard } from './board';
import { useEdit } from './parts';
import { ListSkeleton, ProblemList, ProblemTable, TableSkeleton } from './table';
import { Toolbar, type View } from './toolbar';
import { FILTER_KEYS, filterProblems, readParams, type Sort, sortProblems } from './view';

/* ---------- Mémoire de la vue ---------- */

const onStorage = (f: () => void) => {
  window.addEventListener('storage', f);
  return () => window.removeEventListener('storage', f);
};
/** Préférence propre à ce navigateur, partagée entre ses onglets. */
function useStored(key: string, fallback: string) {
  const value = useSyncExternalStore(onStorage, () => localStorage.getItem(key) ?? fallback, () => fallback);
  const set = (v: string) => {
    localStorage.setItem(key, v);
    // Le navigateur ne prévient que les autres onglets.
    window.dispatchEvent(new StorageEvent('storage', { key }));
  };
  return [value, set] as const;
}

const NARROW = '(max-width: 767px)';
const onNarrow = (f: () => void) => {
  const m = matchMedia(NARROW);
  m.addEventListener('change', f);
  return () => m.removeEventListener('change', f);
};
const useNarrow = () => useSyncExternalStore(onNarrow, () => matchMedia(NARROW).matches, () => false);

/* ---------- Adresse ---------- */

/** Écrit l'adresse sans navigation. Part de `location`, pas du dernier rendu : deux choix rapprochés s'ajoutent. */
function writeParams(change: (p: URLSearchParams) => void) {
  const p = new URLSearchParams(location.search);
  change(p);
  const qs = p.toString();
  if (qs !== location.search.slice(1)) window.history.replaceState(null, '', qs ? `?${qs}` : location.pathname);
}

const writeSort = ({ key, reverse }: Sort) =>
  writeParams((p) => {
    p.delete('tri');
    p.delete('ordre');
    if (key !== 'maj') p.set('tri', key);
    if (reverse) p.set('ordre', 'inverse');
  });

/** La frappe reste locale et immédiate ; l'adresse suit après une pause. */
function useQueryText(url: string) {
  const [q, setQ] = useState(url);
  const written = useRef(url);
  useEffect(() => {
    const t = setTimeout(() => {
      written.current = q;
      writeParams((p) => (q ? p.set('q', q) : p.delete('q')));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  // L'adresse a changé sans nous (lien « Problèmes » de la barre) : le champ la suit.
  useEffect(() => {
    if (url === written.current) return;
    written.current = url;
    setQ(url);
  }, [url]);
  return [q, setQ] as const;
}

/* ---------- Page ---------- */

/** Un seul défilement, dans les deux sens : l'en-tête reste à gauche, les noms de colonnes restent en haut. */
function Frame({ minWidth, header, children }: { minWidth?: number; header: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar crumbs={[{ label: 'Problèmes', icon: <ListChecksIcon size={16} weight="fill" /> }]} />
      <motion.div layoutScroll className="@container min-h-0 flex-1 overflow-auto">
        <div style={{ minWidth }} className="pb-24">
          <header className="sticky left-0 w-[100cqw] px-4 pt-6 pb-3 md:px-10 md:pt-10">
            <h1 className="mb-4 text-[28px] leading-tight font-bold tracking-[-0.015em] md:text-[32px]">Problèmes</h1>
            {header}
          </header>
          <div className="px-4 md:px-10">{children}</div>
        </div>
      </motion.div>
    </div>
  );
}

export function Problems() {
  const params = useSearchParams();
  const { data, error, refetch, isFetching } = useProblems();
  const [stored, setView] = useStored('agora.vue', 'tableau');
  const [group, setGroup] = useStored('agora.groupe', '');
  const [q, setQ] = useQueryText(params.get('q') ?? '');
  const narrow = useNarrow();
  const onEdit = useEdit();

  const view: View = stored === 'colonnes' ? 'colonnes' : 'tableau';
  const grouped = group === 'statut';
  const { filters, sort } = useMemo(() => readParams(params), [params]);
  const search = useDeferredValue(q);
  const list = useMemo(() => data && sortProblems(filterProblems(data, filters, search), sort), [data, filters, search, sort]);

  const clear = () => {
    setQ('');
    writeParams((p) => FILTER_KEYS.forEach((k) => p.delete(k)));
  };
  const board = view === 'colonnes';
  const has = !!list?.length;
  const loading = !data && !error;

  let body: ReactNode;
  if (loading) body = <div role="status" aria-label="Chargement des problèmes">{board ? <BoardSkeleton /> : narrow ? <ListSkeleton /> : <TableSkeleton />}</div>;
  else if (!data) {
    body = (
      <Empty title="Les problèmes n’ont pas pu être chargés" action={<Button loading={isFetching} onClick={() => void refetch()}>Réessayer</Button>}>
        {error?.message}
      </Empty>
    );
  } else if (!data.length) body = <First />;
  else if (!has) body = <Empty title="Aucun problème ne correspond" action={<Button onClick={clear}>Effacer les filtres</Button>}>Élargissez la recherche ou retirez un filtre.</Empty>;
  else if (board) body = <ProblemBoard list={list!} sort={sort} onEdit={onEdit} />;
  else if (narrow) body = <ProblemList list={list!} grouped={grouped} onEdit={onEdit} />;
  else body = <ProblemTable list={list!} grouped={grouped} onEdit={onEdit} sort={sort} onSort={writeSort} />;

  return (
    <Frame
      minWidth={!loading && !has ? undefined : board ? 1180 : narrow ? undefined : 1190}
      header={
        data && !data.length ? null : (
          <Toolbar
            view={view}
            onView={setView}
            grouped={grouped}
            onGrouped={(g) => setGroup(g ? 'statut' : '')}
            filters={filters}
            onFilter={(key, values) =>
              writeParams((p) => {
                p.delete(key);
                values.forEach((v) => p.append(key, v));
              })
            }
            sort={sort}
            onSort={writeSort}
            q={q}
            onQ={setQ}
            onClear={clear}
          />
        )
      }
    >
      <p aria-live="polite" className="sr-only">
        {data && list && list.length !== data.length ? `${list.length} sur ${data.length} problèmes affichés` : ''}
      </p>
      {body}
    </Frame>
  );
}

/** Première visite : on écrit le problème tout de suite, sans passer par une page vide. */
function First() {
  const { create, pending } = useNewProblem();
  const [title, setTitle] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) create({ title: title.trim() });
  };
  return (
    <form onSubmit={submit} className="max-w-xl pt-2">
      <p className="mb-5 text-[15px] text-soft">Écrivez le premier problème. Vous pourrez ensuite le débattre avec les agents et comparer les solutions.</p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input big autoFocus aria-label="Quel est le problème ?" placeholder="Quel est le problème ?" value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} />
        <Button type="submit" variant="primary" size="lg" loading={pending} disabled={!title.trim()}>Créer le problème</Button>
      </div>
    </form>
  );
}
