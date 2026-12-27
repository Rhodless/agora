'use client';

import {
  ArrowElbowDownLeftIcon, GearSixIcon, LightbulbIcon, ListChecksIcon, MagnifyingGlassIcon, PlusIcon, TrayIcon, UsersIcon,
} from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';
import { Dialog } from 'radix-ui';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { ProblemIcon } from '@/components/problems/pickers';
import { Kbd, Spinner } from '@/components/ui/controls';
import { ActorAvatar, Pill, Skeleton } from '@/components/ui/display';
import { useReturnFocus } from '@/components/ui/overlay';
import { useDirectory, useMe, useProblems, useSearch } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { fold } from '@/lib/fold';
import { formatAgo, SOLUTION_STATUS, STATUS } from '@/lib/labels';
import { highlight } from './highlight';
import { messageHref } from './links';
import { canNavigate } from './stream';
import { useNewProblem } from './use-new-problem';

const OPEN = 'agora:palette';
export const openPalette = () => void window.dispatchEvent(new Event(OPEN));

export function Palette() {
  const [open, setOpen] = useState(false);
  const returnFocus = useReturnFocus(open);
  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: globalThis.KeyboardEvent) => {
      // Un éditeur peut garder ⌘K pour un lien : il annule l'évènement et la palette reste fermée.
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      setOpen((o) => !o);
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
          className="fixed inset-x-0 top-[12vh] z-50 mx-auto flex max-h-[min(560px,76vh)] w-[calc(100vw-24px)] max-w-[640px] flex-col overflow-hidden rounded-xl bg-paper shadow-dialog outline-none data-[state=closed]:animate-dialog-out data-[state=open]:animate-dialog"
        >
          <Dialog.Title className="sr-only">Rechercher</Dialog.Title>
          <Body close={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const CREATE = 'nouveau-titre';
interface Item {
  id: string;
  icon: ReactNode;
  title: string;
  detail?: string;
  /** Titre fixe d'une action : pas de surlignage. */
  plain?: boolean;
  aside?: ReactNode;
  run: () => unknown;
}

function Body({ close }: { close: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  const [active, setActive] = useState(0);
  const { data: me } = useMe();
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
  const go = (href: string) => () => canNavigate() && router.push(href);
  const data = searching ? search.data : undefined;
  // Résultats d'une frappe précédente : affichés, mais ni « aucun résultat » ni Entrée ne s'y fient.
  const stale = searching && !search.isError && (term !== query || search.isPlaceholderData || !data);
  const waiting = searching && !data && !search.isError;

  const actions: Item[] = [
    { id: 'nouveau', icon: <PlusIcon size={16} weight="bold" />, title: 'Nouveau problème', aside: <Kbd>C</Kbd>, run: () => create() },
    { id: 'problemes', icon: <ListChecksIcon size={18} weight="fill" />, title: 'Problèmes', run: go('/') },
    { id: 'boite', icon: <TrayIcon size={18} weight="fill" />, title: 'Boîte de réception', run: go('/boite') },
    { id: 'reglages', icon: <GearSixIcon size={18} weight="fill" />, title: 'Réglages', run: go('/reglages') },
    ...(me?.role === 'admin' ? [{ id: 'membres', icon: <UsersIcon size={18} weight="fill" />, title: 'Membres', run: go('/reglages/membres') }] : []),
  ];

  const groups: { label: string; items: Item[] }[] = searching
    ? [
        {
          label: 'Problèmes',
          items: (data?.problems ?? []).map((p) => ({
            id: `p-${p.id}`,
            icon: <ProblemIcon icon={p.icon} size={15} />,
            title: p.title || 'Sans titre',
            detail: p.excerpt,
            aside: <Pill dot color={STATUS[p.status].color}>{STATUS[p.status].label}</Pill>,
            run: go(`/p/${p.id}`),
          })),
        },
        {
          label: 'Solutions',
          items: (data?.solutions ?? []).map((s) => ({
            id: `s-${s.id}`,
            icon: <LightbulbIcon size={18} weight="fill" />,
            title: s.title || 'Sans titre',
            detail: s.problemTitle || 'Sans titre',
            aside: <Pill color={SOLUTION_STATUS[s.status].color}>{SOLUTION_STATUS[s.status].label}</Pill>,
            run: go(`/p/${s.problemId}?vue=page#solution-${s.id}`),
          })),
        },
        {
          label: 'Messages',
          items: (data?.messages ?? []).map((m) => ({
            id: `m-${m.id}`,
            icon: <ActorAvatar kind={m.authorKind} id={m.authorId} size={18} />,
            title: m.excerpt,
            detail: `${name(m.authorId)} dans ${m.problemTitle || 'Sans titre'}`,
            aside: <span className="text-xs text-faint">{formatAgo(m.createdAt)}</span>,
            run: go(messageHref(m.problemId, m.id, m.threadId)),
          })),
        },
        {
          label: 'Actions',
          items: [
            ...actions.filter((a) => a.id !== 'nouveau' && fold(a.title).includes(fold(query))),
            {
              id: CREATE,
              icon: <PlusIcon size={16} weight="bold" />,
              title: `Nouveau problème « ${query} »`,
              plain: true,
              run: () => create({ title: query }),
            },
          ],
        },
      ].filter((g) => g.items.length)
    : [
        {
          label: 'Récents',
          items: (problems.data ?? [])
            .toSorted((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, 6)
            .map((p) => ({
              id: `p-${p.id}`,
              icon: <ProblemIcon icon={p.icon} size={15} />,
              title: p.title || 'Sans titre',
              aside: <span className="text-xs text-faint">{formatAgo(p.updatedAt)}</span>,
              run: go(`/p/${p.id}`),
            })),
        },
        { label: 'Actions', items: actions },
      ].filter((g) => g.items.length);

  const items = groups.flatMap((g) => g.items);
  const index = Math.min(active, items.length - 1);
  const optionId = (id: string) => `${listId}-${id}`;
  const none = searching && !stale && data && !data.problems.length && !data.solutions.length && !data.messages.length;

  const move = (to: number) => {
    const next = (to + items.length) % items.length;
    setActive(next);
    document.getElementById(optionId(items[next].id))?.scrollIntoView({ block: 'nearest' });
  };
  const run = (item: Item) => {
    close();
    item.run();
  };
  // Entrée tapée avant la réponse : on ouvre le premier résultat dès qu'il arrive. Sans résultat, on ne crée rien à la place de la personne.
  const queued = useRef(false);
  useEffect(() => {
    if (!queued.current || stale) return;
    queued.current = false;
    const item = items[index];
    if (data && item && item.id !== CREATE) run(item);
  });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    queued.current = e.key === 'Enter' && stale;
    if (e.key === 'ArrowDown') move(index + 1);
    else if (e.key === 'ArrowUp') move(index - 1);
    else if (e.key === 'Enter') !stale && run(items[index]);
    else return;
    e.preventDefault();
  };

  return (
    <>
      <div className="flex h-12 shrink-0 items-center gap-2.5 border-b border-line px-4">
        <MagnifyingGlassIcon size={18} weight="bold" className="shrink-0 text-faint" />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={items[index] && optionId(items[index].id)}
          aria-autocomplete="list"
          aria-label="Rechercher un problème, une solution ou un message"
          placeholder="Rechercher un problème, une solution, un message"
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

      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {none && <p role="status" className="px-2.5 pt-2 pb-3 text-sm text-soft">Aucun résultat pour « {query} ».</p>}
        {searching && search.isError && <p role="alert" className="px-2.5 pt-2 pb-3 text-sm text-red">{search.error.message}</p>}
        {(waiting || (!searching && problems.isPending)) && (
          <div role="status" aria-label="Chargement">
            {[58, 72, 44, 64].map((w) => (
              <div key={w} className="flex h-10 items-center gap-2.5 px-2.5">
                <Skeleton className="size-[18px] shrink-0" />
                <div style={{ width: `${w}%` }}><Skeleton className="h-3.5" /></div>
              </div>
            ))}
          </div>
        )}
        <div role="listbox" id={listId} aria-label="Résultats">
          {groups.map((g) => (
            <div key={g.label} role="group" aria-labelledby={`${listId}-${g.label}`} className="pb-1.5">
              <p id={`${listId}-${g.label}`} className="px-2.5 pt-1.5 pb-1 text-xs font-[550] text-faint">{g.label}</p>
              {g.items.map((item) => {
                const on = item === items[index];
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
                      <span className="block truncate text-sm">{item.plain ? item.title : <Marked text={item.title} query={searching ? query : ''} />}</span>
                      {item.detail && <span className="block truncate text-xs text-soft"><Marked text={item.detail} query={query} /></span>}
                    </span>
                    {item.aside && <span className="shrink-0 max-sm:hidden">{item.aside}</span>}
                    <ArrowElbowDownLeftIcon size={14} weight="bold" className={cn('shrink-0 text-soft max-sm:hidden', !on && 'invisible')} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <footer className="flex h-9 shrink-0 items-center gap-4 border-t border-line px-4 text-xs text-soft max-md:hidden">
        <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> Parcourir</span>
        <span className="flex items-center gap-1"><Kbd>↵</Kbd> Ouvrir</span>
        <span className="flex items-center gap-1"><Kbd>Échap</Kbd> Fermer</span>
      </footer>
    </>
  );
}

const Marked = ({ text, query }: { text: string; query: string }) =>
  highlight(text, query).map((part, i) =>
    part.hit ? <mark key={i} className="rounded-xs bg-tag-yellow text-ink">{part.text}</mark> : part.text,
  );
