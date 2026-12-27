'use client';

import {
  ArrowElbowDownLeftIcon,
  GearSixIcon,
  LightbulbIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  SparkleIcon,
  TrayIcon,
} from '@phosphor-icons/react';
import { Dialog } from 'radix-ui';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ProblemIcon, StatusPill } from '@/components/problems/pickers';
import { GROUPS } from '@/components/settings/tabs';
import { Kbd, Spinner } from '@/components/ui/controls';
import { ActorAvatar, Pill, Skeleton } from '@/components/ui/display';
import { useReturnFocus } from '@/components/ui/overlay';
import { useDirectory, useProblems, useSearch } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { SOLUTION_COLOR } from '@/lib/colors';
import { fold } from '@/lib/fold';
import { useDates, useT, useWords } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import { navigate } from '@/lib/router';
import { highlight } from './highlight';
import { messageHref } from './links';
import { useNewProblem } from './use-new-problem';

const OPEN = 'agora:palette';
export const openPalette = () => void window.dispatchEvent(new Event(OPEN));

export function Palette() {
  const t = useT('shell');
  const [open, setOpen] = useState(false);
  const returnFocus = useReturnFocus(open);
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: globalThis.KeyboardEvent) => {
      // An editor can keep ⌘K for a link: it cancels the event and the palette stays closed.
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k')
        return;
      e.preventDefault();
      // Another window is waiting for an answer: opened over it, the palette would leave it behind on the next page.
      setOpen((o) => !o && !document.querySelector('[role=dialog][data-state=open],[role=alertdialog]'));
    };
    window.addEventListener(OPEN, show);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(OPEN, show);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[#0f0f0f66] data-[state=closed]:animate-fade-out data-[state=open]:animate-fade" />
        <Dialog.Content
          aria-describedby={undefined}
          onCloseAutoFocus={returnFocus}
          className="fixed inset-x-0 top-[12vh] z-50 mx-auto flex h-[min(560px,76vh)] w-[calc(100vw-24px)] max-w-[640px] flex-col overflow-hidden rounded-xl bg-paper shadow-dialog outline-none data-[state=closed]:animate-dialog-out data-[state=open]:animate-dialog"
        >
          <Dialog.Title className="sr-only">{t('search')}</Dialog.Title>
          <Results close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const CREATE = 'create-named';
interface Item {
  id: string;
  icon: ReactNode;
  title: string;
  detail?: string;
  /** Fixed title of an action: nothing to highlight. */
  plain?: boolean;
  aside?: ReactNode;
  run: () => unknown;
}

function Results({ close }: { close: () => void }) {
  const t = useT('shell');
  const words = useT('common');
  const draft = useT('problem.draft');
  const settings = useT('settings.nav');
  const labels = useWords();
  const dates = useDates();
  const untitled = words('untitled');
  const listId = useId();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const { name } = useDirectory();
  const problems = useProblems();
  const search = useSearch(term);
  const { create } = useNewProblem();

  useEffect(() => {
    const t = setTimeout(() => setTerm(text.trim()), 120);
    return () => clearTimeout(t);
  }, [text]);

  const query = text.trim();
  const searching = query.length > 1;
  const go = (href: string) => () => navigate(href);
  const data = searching ? search.data : undefined;
  // Results of an earlier keystroke: shown, but neither "no results" nor Enter relies on them.
  const stale = searching && !search.isError && (term !== query || search.isPlaceholderData || !data);
  const waiting = searching && !data && !search.isError;

  const actions: Item[] = [
    {
      id: 'create',
      icon: <PlusIcon size={16} weight="bold" />,
      title: t('newProblem'),
      aside: <Kbd>C</Kbd>,
      run: () => create(),
    },
    {
      id: 'write',
      icon: <SparkleIcon size={18} weight="fill" />,
      title: draft('new'),
      run: () => create({ write: true }),
    },
    { id: 'problems', icon: <ListChecksIcon size={18} weight="fill" />, title: t('problems'), run: go('/') },
    { id: 'inbox', icon: <TrayIcon size={18} weight="fill" />, title: t('inbox'), run: go('/inbox') },
    { id: 'settings', icon: <GearSixIcon size={18} weight="fill" />, title: t('settings'), run: go('/settings') },
  ];

  const pages = GROUPS.flatMap((g): Item[] =>
    g.tabs.map(({ id, Icon }) => ({
      id: `settings-${id}`,
      icon: <Icon size={18} weight="fill" />,
      title: settings(id),
      detail: t('settings'),
      run: go(`/settings/${id}`),
    })),
  );

  const groups: { label: string; items: Item[] }[] = searching
    ? [
        {
          label: t('problems'),
          items: (data?.problems ?? []).map((p) => ({
            id: `p-${p.id}`,
            icon: <ProblemIcon icon={p.icon} size={15} />,
            title: p.title || untitled,
            detail: p.excerpt,
            aside: <StatusPill value={p.status} />,
            run: go(`/p/${p.id}`),
          })),
        },
        {
          label: t('palette.solutions'),
          items: (data?.solutions ?? []).map((s) => ({
            id: `s-${s.id}`,
            icon: <LightbulbIcon size={18} weight="fill" />,
            title: s.title || untitled,
            detail: s.problemTitle || untitled,
            aside: <Pill color={SOLUTION_COLOR[s.status]}>{labels.solution(s.status)}</Pill>,
            run: go(`/p/${s.problemId}?view=page#solution-${s.id}`),
          })),
        },
        {
          label: t('palette.messages'),
          items: (data?.messages ?? []).map((m) => ({
            id: `m-${m.id}`,
            icon: <ActorAvatar kind={m.authorKind} id={m.authorId} size={18} />,
            title: m.excerpt,
            detail: t('palette.messageIn', { name: name(m.authorId), title: m.problemTitle || untitled }),
            aside: <span className="text-xs text-faint">{dates.ago(m.createdAt)}</span>,
            run: go(messageHref(m.problemId, m.id, m.threadId)),
          })),
        },
        {
          label: t('palette.actions'),
          items: [
            ...[...actions.slice(1), ...pages].filter((a) => fold(a.title).includes(fold(query))),
            {
              id: CREATE,
              icon: <PlusIcon size={16} weight="bold" />,
              title: t('palette.createNamed', { title: query }),
              plain: true,
              run: () => create({ title: query }),
            },
          ],
        },
      ].filter((g) => g.items.length)
    : [
        {
          label: t('palette.recent'),
          items: (problems.data ?? [])
            .toSorted((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, 6)
            .map((p) => ({
              id: `p-${p.id}`,
              icon: <ProblemIcon icon={p.icon} size={15} />,
              title: p.title || untitled,
              aside: <span className="text-xs text-faint">{dates.ago(p.updatedAt)}</span>,
              run: go(`/p/${p.id}`),
            })),
        },
        { label: t('palette.actions'), items: actions },
      ].filter((g) => g.items.length);

  const items = groups.flatMap((g) => g.items);
  // An event can shorten the list under the selection.
  const index = Math.min(active, items.length - 1);
  const current = items[index];
  const optionId = (id: string) => `${listId}-${id}`;
  // Only the offer to create it is left.
  const none = searching && !stale && !!data && items.length === 1;

  const move = (to: number) => {
    const next = (to + items.length) % items.length;
    setActive(next);
    const item = items[next];
    if (item) document.getElementById(optionId(item.id))?.scrollIntoView({ block: 'nearest' });
  };
  const run = (item: Item) => {
    close();
    item.run();
  };
  // Enter typed before the response: the first result opens as soon as it arrives. Without one, nothing is created on
  // the person's behalf.
  const queued = useRef(false);
  useEffect(() => {
    if (!queued.current || stale) return;
    queued.current = false;
    if (data && current && current.id !== CREATE) run(current);
  });
  const onKeyDown = (e: KeyboardEvent) => {
    if (isComposing(e)) return;
    queued.current = e.key === 'Enter' && stale;
    if (e.key === 'ArrowDown') move(index + 1);
    else if (e.key === 'ArrowUp') move(index - 1);
    else if (e.key === 'Enter') !stale && current && run(current);
    else return;
    e.preventDefault();
  };

  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-4">
        <MagnifyingGlassIcon size={18} weight="bold" className="shrink-0 text-icon" />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={current && optionId(current.id)}
          aria-autocomplete="list"
          aria-label={t('palette.label')}
          placeholder={t('palette.placeholder')}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-full min-w-0 flex-1 bg-transparent text-base placeholder:text-faint"
        />
        {searching && search.isFetching && <Spinner className="text-faint" />}
      </div>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: not an action. The field keeps the focus, neither a click
          between two rows nor Tab takes it away. */}
      <div tabIndex={-1} onMouseDown={(e) => e.preventDefault()} className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {none && (
          <p role="status" className="px-2.5 pt-2 pb-3 text-sm wrap-anywhere text-soft">
            {t('palette.none', { query })}
          </p>
        )}
        {searching && search.isError && (
          <p role="alert" className="px-2.5 pt-2 pb-3 text-sm text-red">
            {search.error.message}
          </p>
        )}
        {(waiting || (!searching && problems.isPending)) && (
          <div role="status" aria-label={words('loading')}>
            {[58, 72, 44, 64].map((w) => (
              <div key={w} className="flex h-10 items-center gap-2.5 px-2.5">
                <Skeleton className="size-[18px] shrink-0" />
                <div style={{ width: `${w}%` }}>
                  <Skeleton className="h-3.5" />
                </div>
              </div>
            ))}
          </div>
        )}
        <div role="listbox" id={listId} aria-label={t('palette.results')}>
          {groups.map((g) => (
            <div key={g.label} role="group" aria-labelledby={`${listId}-${g.label}`} className="pb-1.5">
              <p id={`${listId}-${g.label}`} className="px-2.5 pt-1.5 pb-1 text-xs font-[550] text-faint">
                {g.label}
              </p>
              {g.items.map((item) => {
                const on = item === current;
                return (
                  <div
                    key={item.id}
                    id={optionId(item.id)}
                    role="option"
                    aria-selected={on}
                    onPointerMove={() => !on && setActive(items.indexOf(item))}
                    onClick={() => run(item)}
                    className={cn('flex min-h-10 items-center gap-2.5 rounded-md px-2.5 py-1.5', on && 'bg-hover')}
                  >
                    <span className="flex w-[18px] shrink-0 justify-center text-soft">{item.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">
                        {item.plain ? item.title : <Marked text={item.title} query={searching ? query : ''} />}
                      </span>
                      {item.detail && (
                        <span className="block truncate text-xs text-soft">
                          <Marked text={item.detail} query={query} />
                        </span>
                      )}
                    </span>
                    {item.aside && <span className="flex shrink-0 items-center max-sm:hidden">{item.aside}</span>}
                    <ArrowElbowDownLeftIcon
                      size={14}
                      weight="bold"
                      className={cn('shrink-0 text-soft max-sm:hidden', !on && 'invisible')}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <footer className="flex h-9 shrink-0 items-center gap-4 border-t border-line px-4 text-xs text-soft max-md:hidden">
        <span className="flex items-center gap-1">
          <Kbd>↑</Kbd>
          <Kbd>↓</Kbd> {t('palette.browse')}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>↵</Kbd> {t('palette.open')}
        </span>
        <span className="flex items-center gap-1">
          <Kbd>{t('palette.escape')}</Kbd> {t('palette.close')}
        </span>
      </footer>
    </>
  );
}

const Marked = ({ text, query }: { text: string; query: string }) =>
  highlight(text, query).map((part, i) =>
    part.hit ? (
      <mark key={i} className="rounded-xs bg-tag-yellow text-ink">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
