'use client';

import { useQueryClient } from '@tanstack/react-query';
import { ArchiveIcon, DotsThreeIcon, LinkIcon, PlusIcon, StarIcon } from '@phosphor-icons/react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Chat } from '@/components/chat/chat';
import { ProblemIcon } from '@/components/problems/pickers';
import { ArchiveDialog } from '@/components/shell/archive-dialog';
import { copyAndSay } from '@/components/shell/links';
import { TopBar } from '@/components/shell/topbar';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { Button, IconButton } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { ApiError, markRead, useAgents, useArchiving, useFavorite, useMarkNotifications, useMe, useNotifications, useProblem, useProblems, useSendMessage } from '@/lib/client/api';
import { useMedia } from '@/lib/client/use-media';
import { cn } from '@/lib/cn';
import type { Notification, ProblemDetail } from '@/lib/types';
import type { BodyHandle, SaveState } from './body';
import { ProblemDocument } from './document';
import { ProblemLoading, ProblemSkeleton, type View, viewOf } from './skeleton';

const VIEWS: { id: View; label: string }[] = [
  { id: 'page', label: 'Page' },
  { id: 'double', label: 'Page et chat' },
  { id: 'chat', label: 'Chat' },
];

const WIDTH_KEY = 'agora:largeur-chat';
const MIN = 360;
const MAX = 720;
const DEFAULT = 440;
const clamp = (w: number) => Math.round(Math.min(MAX, Math.max(MIN, w)));
// La page garde toujours 360 px, même si la largeur mémorisée vient d'un écran plus grand.
const CHAT_WIDTH = `max(${MIN}px, min(var(--chat), 100% - 360px))`;

const useTabVisible = () =>
  useSyncExternalStore(
    (f) => {
      document.addEventListener('visibilitychange', f);
      return () => document.removeEventListener('visibilitychange', f);
    },
    () => document.visibilityState === 'visible',
    () => true,
  );

const never = () => () => {};
/**
 * La page est hydratée après la barre latérale (frontière de loading.tsx), quand leurs données communes sont déjà là :
 * le premier rendu doit rester celui du serveur.
 */
export const ProblemView = ({ id }: { id: string }) => (useSyncExternalStore(never, () => true, () => false) ? <Problem id={id} /> : <ProblemLoading />);

function Problem({ id }: { id: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const wide = useMedia('(min-width: 1100px)', true);
  const tabVisible = useTabVisible();
  const { data: problem, error, refetch, isFetching } = useProblem(id);
  const unread = !!useProblems().data?.find((p) => p.id === id)?.unread;
  const { data: agents } = useAgents();
  const send = useSendMessage(id);
  const body = useRef<BodyHandle>(null);
  const [saveState, setSaveState] = useState<SaveState | null>(null);
  const [asking, setAsking] = useState(false);

  const thread = params.get('fil');
  const focusMessage = params.get('message');
  const view = viewOf(params, wide);

  /** Remplace l'adresse sans ajouter d'étape à l'historique, sauf avec `push`. */
  const setParams = (patch: Record<string, string | null>, push = false) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    // `etape` : le fil ouvert a sa propre étape dans l'historique.
    const state = { etape: next.has('fil') && (push || !!history.state?.etape) };
    history[push ? 'pushState' : 'replaceState'](state, '', next.size ? `${pathname}?${next}` : pathname);
  };

  /** En onglets, un fil couvre tout l'écran : il s'ouvre comme une page, et le retour du navigateur le ferme. */
  const showThread = (fil: string | null) => {
    if (!wide && thread && !fil && history.state?.etape) return history.back();
    // Fermer un fil ouvert par un lien laisse sur le chat.
    setParams({ fil, message: null, ...(!wide && { vue: 'chat' }) }, !wide && !!fil && !thread);
  };

  const ask = async (text: string) => {
    if (asking) return;
    if (agents && !agents.some((a) => a.enabled)) return toast.error('Aucun agent n’est actif. Activez-en un dans Réglages, Agents.');
    setAsking(true);
    setParams({ vue: !wide ? 'chat' : view === 'page' ? 'double' : view, fil: null, message: null });
    try {
      // Les agents lisent la page côté serveur : elle doit être à jour avant leur convocation.
      await body.current?.flush();
      await send.mutateAsync({ text: `<@agents> ${text}` });
    } catch {
      // L'envoi affiche déjà son erreur.
    }
    setAsking(false);
  };

  const title = problem && (problem.title || 'Sans titre');
  useEffect(() => {
    if (title) document.title = `${title} · Agora`;
  }, [title]);

  const loaded = !!problem;
  const opened = useRef(false);
  const chatVisible = loaded && tabVisible && view !== 'page';
  useEffect(() => {
    if (!chatVisible || (opened.current && !unread)) return;
    opened.current = true;
    markRead(qc, id);
  }, [chatVisible, unread, qc, id]);

  // La page à l'écran lit « vous a confié ce problème » ; un fil à l'écran lit les siennes. Y compris celles qui arrivent entre-temps.
  const { data: notes } = useNotifications();
  const { mutate: readNotes } = useMarkNotifications();
  const onScreen = (n: Notification) => (n.kind === 'assigned' ? n.problemId === id : chatVisible && !!thread && n.threadId === thread);
  const seen = loaded && tabVisible ? notes?.filter((n) => !n.readAt && onScreen(n)).map((n) => n.id).join() : '';
  useEffect(() => {
    if (seen) readNotes({ ids: seen.split(',') });
  }, [seen, readNotes]);

  const leaving = useArchiving(id);
  const missing = error instanceof ApiError && error.status === 404;
  if (!leaving && (missing || (error && !problem))) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <TopBar crumbs={[{ label: 'Problèmes', href: '/' }]} />
        <div className="flex flex-1 items-center justify-center pb-24">
          {missing ? (
            <Empty title="Ce problème n’existe pas" action={<Button onClick={() => router.push('/')}>Voir les problèmes</Button>}>
              Il a peut-être été archivé, ou le lien est incomplet.
            </Empty>
          ) : (
            <Empty title="La page ne s’est pas chargée" action={<Button loading={isFetching} onClick={() => refetch()}>Réessayer</Button>}>
              {error.message}
            </Empty>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar
        crumbs={[
          { label: 'Problèmes', href: '/' },
          ...(problem ? [{ label: title!, icon: <ProblemIcon icon={problem.icon} size={16} /> }] : []),
        ]}
      >
        {problem && <SaveNote state={saveState} onRetry={() => void body.current?.flush()} />}
        {wide && <ViewSwitch view={view} dot={unread && view === 'page'} onChange={(vue) => setParams({ vue })} />}
        {problem && <Actions problem={problem} />}
      </TopBar>
      {!wide && <ViewSwitch tabs view={view} dot={unread && view === 'page'} onChange={(vue) => setParams({ vue })} />}
      <Panes
        view={view}
        wide={wide}
        page={problem ? <ProblemDocument problem={problem} body={body} asking={asking} onAsk={ask} onState={setSaveState} /> : <ProblemSkeleton />}
        chat={
          <Chat
            problemId={id}
            threadId={thread}
            onThread={showThread}
            layout={wide && view === 'chat' ? 'full' : 'panel'}
            focusMessageId={focusMessage}
          />
        }
      />
    </div>
  );
}

function SaveNote({ state, onRetry }: { state: SaveState | null; onRetry: () => void }) {
  if (state === 'failed')
    return (
      <button type="button" onClick={onRetry} className="h-7 shrink-0 rounded-md px-1.5 text-[13px] text-red hover:bg-red-wash pointer-coarse:h-10">
        Non enregistré, réessayer
      </button>
    );
  if (state === 'conflict') return <span className="shrink-0 px-1.5 text-[13px] text-red">Non enregistré</span>;
  return state && <span className="shrink-0 px-1.5 text-[13px] text-faint max-sm:hidden">{state === 'saving' ? 'Enregistrement…' : 'Enregistré'}</span>;
}

/** Trois vues sur grand écran, deux onglets en dessous de 1100 px. */
function ViewSwitch({ view, tabs, dot, onChange }: { view: View; tabs?: boolean; dot: boolean; onChange: (v: View) => void }) {
  return (
    <div role="group" aria-label="Affichage" className={tabs ? 'flex h-10 shrink-0 border-b border-line px-2' : 'mx-1 flex h-7 shrink-0 items-center rounded-md bg-hover p-0.5'}>
      {VIEWS.filter((v) => !tabs || v.id !== 'double').map((v) => {
        const on = v.id === view;
        return (
          <button
            key={v.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(v.id)}
            className={cn(
              'relative inline-flex items-center justify-center gap-1.5 font-[550] transition-colors duration-150',
              tabs ? 'flex-1 text-sm' : 'h-6 rounded px-2 text-[13px] pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2',
              on ? 'text-ink' : 'text-soft hover:text-ink',
              on && !tabs && 'bg-paper shadow-[0_0_0_1px_var(--color-line-strong)]',
              on && tabs && 'after:absolute after:inset-x-4 after:-bottom-px after:h-0.5 after:bg-ink',
            )}
          >
            {v.label}
            {dot && v.id === 'chat' && <span role="img" aria-label="Nouveaux messages" className="size-2 rounded-full bg-blue" />}
          </button>
        );
      })}
    </div>
  );
}

function Actions({ problem: p }: { problem: ProblemDetail }) {
  const favorite = useFavorite();
  const { create } = useNewProblem();
  const { data: me } = useMe();
  const canArchive = me?.role === 'admin' || p.createdBy === me?.id;
  const [confirming, setConfirming] = useState(false);
  const copy = () => copyAndSay(`${location.origin}/p/${p.id}`);

  return (
    <>
      <IconButton label={p.favorite ? 'Retirer des favoris' : 'Ajouter aux favoris'} onClick={() => favorite.mutate({ id: p.id, on: !p.favorite })}>
        <StarIcon size={18} weight={p.favorite ? 'fill' : 'bold'} className={p.favorite ? 'text-[#e0a526]' : undefined} />
      </IconButton>
      <IconButton label="Copier le lien" className="max-sm:hidden" onClick={() => void copy()}>
        <LinkIcon size={18} weight="bold" />
      </IconButton>
      <Menu align="end" trigger={<IconButton label="Autres actions"><DotsThreeIcon size={18} weight="bold" /></IconButton>}>
        <MenuItem icon={<LinkIcon size={16} weight="bold" />} onSelect={() => void copy()}>Copier le lien</MenuItem>
        <MenuItem icon={<PlusIcon size={16} weight="bold" />} onSelect={() => create()}>Nouveau problème</MenuItem>
        <MenuSeparator />
        <MenuItem danger={canArchive} disabled={!canArchive} hint={canArchive ? undefined : 'Réservé à l’auteur'} icon={<ArchiveIcon size={16} weight="fill" />} onSelect={() => setConfirming(true)}>Archiver</MenuItem>
      </Menu>
      <ArchiveDialog problem={p} open={confirming} onOpenChange={setConfirming} />
    </>
  );
}

const SLIDE = 'transition-[width,transform,visibility] duration-[240ms] ease-out group-data-[dragging]/panes:transition-none';

/** Page et chat restent montés dans toutes les vues : le chat glisse par-dessus la page, les brouillons survivent. */
function Panes({ view, wide, page, chat }: { view: View; wide: boolean; page: ReactNode; chat: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT);
  // Avant la première peinture, pour ne pas voir la colonne changer de largeur.
  useLayoutEffect(() => {
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    if (saved) setWidth(clamp(saved));
  }, []);

  const commit = (w: number) => {
    setWidth(w);
    localStorage.setItem(WIDTH_KEY, String(w));
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const grip = rect.right - e.clientX - (handle.parentElement?.offsetWidth ?? width);
    let w = width;
    handle.setPointerCapture(e.pointerId);
    el.dataset.dragging = '';
    // Pendant le geste, seule la variable CSS bouge : ni la page ni le chat ne sont rendus à nouveau.
    const move = (m: globalThis.PointerEvent) => {
      w = clamp(Math.min(rect.right - m.clientX - grip, rect.width - MIN));
      el.style.setProperty('--chat', `${w}px`);
    };
    const end = () => {
      handle.removeEventListener('pointermove', move);
      delete el.dataset.dragging;
      commit(w);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', end, { once: true });
  };

  // Largeur à l'écran : la fenêtre peut être trop étroite pour celle qui est mémorisée.
  const fit = (w: number) => clamp(Math.min(w, box.current!.offsetWidth - MIN));
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 80 : 20;
    const next = { ArrowLeft: fit(width) + step, ArrowRight: fit(width) - step, Home: MIN, End: MAX }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    commit(fit(next));
  };

  const split = wide && view !== 'page';
  return (
    <div ref={box} style={{ '--chat': `${width}px` } as CSSProperties} className={cn('group/panes relative min-h-0 flex-1 overflow-clip border-line data-[dragging]:cursor-col-resize data-[dragging]:select-none', wide && 'border-t')}>
      <section
        aria-label="Page"
        inert={view === 'chat'}
        style={{ width: split ? `calc(100% - ${CHAT_WIDTH})` : '100%', visibility: view === 'chat' ? 'hidden' : 'visible' }}
        className={cn('absolute inset-y-0 left-0 overflow-x-hidden overflow-y-auto', SLIDE)}
      >
        {page}
      </section>
      <section
        aria-label="Chat"
        inert={view === 'page'}
        style={{
          width: wide && view !== 'chat' ? CHAT_WIDTH : '100%',
          transform: view === 'page' ? 'translateX(100%)' : 'none',
          visibility: view === 'page' ? 'hidden' : 'visible',
        }}
        className={cn('absolute inset-y-0 right-0 border-l bg-paper', wide && view !== 'chat' ? 'border-line' : 'border-transparent', SLIDE)}
      >
        {wide && view === 'double' && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Largeur du chat"
            aria-valuemin={MIN}
            aria-valuemax={MAX}
            aria-valuenow={width}
            onPointerDown={onPointerDown}
            // La valeur annoncée part de ce que l'on voit, sans changer la largeur mémorisée.
            onFocus={() => setWidth(fit(width))}
            onKeyDown={onKeyDown}
            onDoubleClick={() => commit(DEFAULT)}
            className="absolute inset-y-0 -left-1 z-30 w-2 cursor-col-resize touch-none outline-none after:absolute after:inset-y-0 after:left-[3px] after:w-0.5 after:transition-colors after:duration-150 hover:after:bg-line-strong focus-visible:after:bg-blue active:after:bg-blue pointer-coarse:before:absolute pointer-coarse:before:inset-y-0 pointer-coarse:before:-inset-x-2"
          />
        )}
        {chat}
      </section>
    </div>
  );
}
