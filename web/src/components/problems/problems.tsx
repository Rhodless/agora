'use client';

import { ListChecksIcon } from '@phosphor-icons/react';
import { motion } from 'motion/react';
import {
  type FormEvent,
  type ReactNode,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useLocale } from 'use-intl';
import { TopBar } from '@/components/shell/topbar';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { useShell } from '@/components/shell/use-shell';
import { Button, Input } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';
import { useLabelData, useProblems } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { useLabels } from '@/lib/labels';
import { navigate, useKeptScroll, useSearchParams } from '@/lib/router';
import { local } from '@/lib/storage';
import { BoardSkeleton, boardWidth, ProblemBoard } from './board';
import { useEdit } from './parts';
import { ListSkeleton, ProblemList, ProblemTable, TableSkeleton } from './table';
import { ProblemsToolbar, type View } from './toolbar';
import { arrange, FILTER_KEYS, keepList, readParams, type Sort } from './view';

/* ---------- Remembered view ---------- */

const onStorage = (f: () => void) => {
  window.addEventListener('storage', f);
  return () => window.removeEventListener('storage', f);
};
/** Preference of this browser, shared between its tabs. */
function useStored(key: string, fallback: string) {
  const value = useSyncExternalStore(
    onStorage,
    () => local.read(key, fallback),
    () => fallback,
  );
  const set = (v: string) => {
    local.write(key, v);
    // The browser only tells the other tabs.
    window.dispatchEvent(new StorageEvent('storage', { key }));
  };
  return [value, set] as const;
}

/* ---------- Address ---------- */

/** Writes the address in place. Starts from `location`, not from the last render: two quick choices add up. */
function writeParams(change: (p: URLSearchParams) => void) {
  // The typing pause can end while the next page loads.
  if (location.pathname !== '/') return;
  const p = new URLSearchParams(location.search);
  change(p);
  const qs = p.toString();
  if (qs !== location.search.slice(1)) navigate(qs ? `?${qs}` : location.pathname, { replace: true });
}

const writeSort = ({ key, reverse }: Sort) =>
  writeParams((p) => {
    p.delete('sort');
    p.delete('order');
    if (key !== 'updated') p.set('sort', key);
    if (reverse) p.set('order', 'reverse');
  });

/** Typing stays local and immediate; the address follows after a pause. */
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
  // The address changed without us (the sidebar's Problems link): the field follows it.
  useEffect(() => {
    if (url === written.current) return;
    written.current = url;
    setQ(url);
  }, [url]);
  return [q, setQ] as const;
}

/* ---------- Page ---------- */

/**
 * A single scroll in both directions: the header stays on the left, column names stay on top. `relative` holds the
 * `sr-only` texts, which would otherwise stretch the shell.
 */
function ProblemsFrame({
  ready,
  minWidth,
  header,
  children,
}: {
  ready: boolean;
  minWidth?: number;
  header: ReactNode;
  children: ReactNode;
}) {
  const t = useT('problems');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar crumbs={[{ label: t('title'), icon: <ListChecksIcon size={16} weight="fill" /> }]} />
      <motion.div
        ref={useKeptScroll<HTMLDivElement>(ready ? 'problems' : null)}
        layoutScroll
        className="@container relative min-h-0 flex-1 overflow-auto"
      >
        <div style={{ minWidth }} className="pb-24">
          <header className="sticky left-0 w-[100cqw] px-4 pt-6 pb-3 md:px-10 md:pt-10">
            <h1 className="mb-4 text-[28px] leading-tight font-[700] tracking-[-0.015em] md:text-[32px]">
              {t('title')}
            </h1>
            {header}
          </header>
          <div className="px-4 md:px-10">{children}</div>
        </div>
      </motion.div>
    </div>
  );
}

export function Problems() {
  const t = useT('problems');
  const retry = useT('common')('retry');
  const locale = useLocale();
  const params = useSearchParams();
  const labels = useLabels();
  const problems = useProblems();
  const stages = useLabelData();
  // One without the other shows nothing true: they load, fail and are asked again together.
  const data = labels.statuses.length ? problems.data : undefined;
  const error = problems.error ?? stages.error;
  const [stored, setView] = useStored('view', 'table');
  const [group, setGroup] = useStored('group', '');
  const [q, setQ] = useQueryText(params.get('q') ?? '');
  const { mobile: narrow } = useShell();

  const view: View = stored === 'board' ? 'board' : 'table';
  const grouped = group === 'status';
  // On the board a card lands where the mark showed it.
  const { held, release, onEdit } = useEdit(view === 'table');
  useEffect(() => keepList(params.size ? `?${params}` : ''), [params]);
  const { filters, sort } = useMemo(() => readParams(params, labels), [params, labels]);
  const search = useDeferredValue(q);
  const list = useMemo(
    () => data && arrange(data, held, filters, search, sort, locale, labels),
    [data, held, filters, search, sort, locale, labels],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: another list is asked for, nothing is held in it.
  useEffect(release, [release, params, search, view, grouped]);

  const clear = () => {
    setQ('');
    writeParams((p) => FILTER_KEYS.forEach((k) => p.delete(k)));
  };
  const board = view === 'board';
  const loading = !data && !error;

  let body: ReactNode;
  if (loading)
    body = (
      <div role="status" aria-label={t('loading')}>
        {board ? <BoardSkeleton /> : narrow ? <ListSkeleton /> : <TableSkeleton />}
      </div>
    );
  else if (!data) {
    body = (
      <Empty
        title={t('loadFailed')}
        action={
          <Button
            loading={problems.isFetching || stages.isFetching}
            onClick={() => (void problems.refetch(), void stages.refetch())}
          >
            {retry}
          </Button>
        }
      >
        {error?.message}
      </Empty>
    );
  } else if (!data.length) body = <NoProblem />;
  else if (!list?.length)
    body = (
      <Empty title={t('noMatch')} action={<Button onClick={clear}>{t('clearFilters')}</Button>}>
        {t('noMatchHint')}
      </Empty>
    );
  else if (board) body = <ProblemBoard list={list} sort={sort} onEdit={onEdit} />;
  else if (narrow) body = <ProblemList list={list} grouped={grouped} onEdit={onEdit} />;
  else body = <ProblemTable list={list} grouped={grouped} onEdit={onEdit} sort={sort} onSort={writeSort} />;

  return (
    <ProblemsFrame
      ready={!loading}
      minWidth={
        !loading && !list?.length
          ? undefined
          : board
            ? 80 + boardWidth(labels.statuses.length || 5)
            : narrow
              ? undefined
              : 1048
      }
      header={
        data && !data.length ? null : (
          <ProblemsToolbar
            view={view}
            onView={setView}
            grouped={grouped}
            onGrouped={(g) => setGroup(g ? 'status' : '')}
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
        {data && list && list.length !== data.length ? t('shown', { shown: list.length, total: data.length }) : ''}
      </p>
      {/* A picker counts as part of its row: moving into it is not leaving, and the row waits until it closes. */}
      <div onPointerLeave={(e) => !e.currentTarget.querySelector('[aria-haspopup][aria-expanded=true]') && release()}>
        {body}
      </div>
    </ProblemsFrame>
  );
}

/** First visit: write the problem right away, without going through an empty page. */
function NoProblem() {
  const t = useT('problems');
  const { create, pending } = useNewProblem();
  const [title, setTitle] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (title.trim()) create({ title: title.trim() });
  };
  return (
    <form onSubmit={submit} className="max-w-xl pt-2">
      <label htmlFor="first-problem" className="mb-2 block text-lg font-semibold">
        {t('first.question')}
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          big
          autoFocus
          id="first-problem"
          className="text-ellipsis"
          aria-describedby="first-hint"
          placeholder={t('first.example')}
          value={title}
          maxLength={300}
          onChange={(e) => setTitle(e.target.value)}
        />
        <Button type="submit" variant="primary" size="lg" loading={pending} disabled={!title.trim()}>
          {t('first.create')}
        </Button>
      </div>
      <p id="first-hint" className="mt-3 text-sm text-soft">
        {t('first.hint')}
      </p>
    </form>
  );
}
