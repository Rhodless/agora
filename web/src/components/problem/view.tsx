'use client';

import { ArchiveIcon, DotsThreeIcon, LinkIcon, PlusIcon, StarIcon } from '@phosphor-icons/react';
import { useQueryClient } from '@tanstack/react-query';
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ReadOnly } from '@/components/chat/bits';
import { Chat } from '@/components/chat/chat';
import { ProblemIcon } from '@/components/problems/pickers';
import { listHref } from '@/components/problems/view';
import { ArchiveDialog } from '@/components/shell/archive-dialog';
import { copyAndSay } from '@/components/shell/links';
import { TopBar } from '@/components/shell/topbar';
import { useNewProblem } from '@/components/shell/use-new-problem';
import { Button, IconButton } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import {
  ApiError,
  markRead,
  useFavorite,
  useMarkNotifications,
  useMe,
  useNotifications,
  useProblem,
  useProblems,
  useRestoreProblem,
  useSendMessage,
} from '@/lib/client/api';
import { useMedia } from '@/lib/client/use-media';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import { navigate, useKeptScroll, useSearchParams } from '@/lib/router';
import { local } from '@/lib/storage';
import { ALL_AGENTS, type Notification, type ProblemSummary } from '@/lib/types';
import type { PageEditorHandle, SaveState } from './body';
import { ProblemDocument, useSummoned } from './document';
import { titleOf } from './draft-state';
import { LAYOUT_KEY, slide, VIEWS, type View, viewOf } from './layout';
import { ProblemSkeleton } from './skeleton';

const WIDTH_KEY = 'chat-width';
const MIN = 360;
const MAX = 720;
const DEFAULT = 440;
const clamp = (w: number) => Math.round(Math.min(MAX, Math.max(MIN, w)));
// The page always keeps 360 px, even if the remembered width comes from a larger screen.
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

export function ProblemView({ id }: { id: string }) {
  const t = useT('problem');
  const c = useT('common');
  const qc = useQueryClient();
  const params = useSearchParams();
  const wide = useMedia('(min-width: 1100px)', true);
  const tabVisible = useTabVisible();
  const { data: problem, error, refetch, isFetching } = useProblem(id);
  // The list already holds the title and the properties: they show at once, and nothing moves when the page arrives.
  const { data: all } = useProblems();
  const listed = all?.find((p) => p.id === id);
  const known = problem ?? listed;
  const unread = !!listed?.unread;
  const { why } = useSummoned();
  const send = useSendMessage(id);
  const scroll = useKeptScroll<HTMLDivElement>(problem ? `page:${id}` : null);
  const body = useRef<PageEditorHandle>(null);
  const [saveState, setSaveState] = useState<SaveState | null>(null);
  const [asking, setAsking] = useState(false);

  const thread = params.get('thread');
  const focusMessage = params.get('message');
  const [kept, setKept] = useState(() => local.read<string | null>(LAYOUT_KEY, null));
  const [last, setLast] = useState<View | null>(null);
  const view = viewOf(params, wide, kept, last);
  if (view !== last) setLast(view);

  /** Replaces the address without adding a step to the history, except with `push`. */
  const setParams = (patch: Record<string, string | null>, push = false) => {
    const next = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
    // `step`: the open thread has its own step in the history.
    const step = next.has('thread') && (push || !!history.state?.step);
    navigate(next.size ? `/p/${id}?${next}` : `/p/${id}`, { replace: !push, state: { step } });
  };

  const choose = (v: View) => {
    if (wide && v !== 'chat') {
      setKept(v);
      local.write(LAYOUT_KEY, v);
    }
    setParams({ view: v });
  };

  /** With tabs, a thread covers the whole screen: it opens like a page, and the browser's back button closes it. */
  const showThread = (next: string | null) => {
    if (!wide && thread && !next && history.state?.step) return history.back();
    // Closing a thread opened by a link stays on the chat.
    setParams(
      { thread: next, message: null, ...((!wide || !next) && { view: wide ? view : 'chat' }) },
      !wide && !!next && !thread,
    );
  };

  const ask = async (text: string) => {
    if (asking) return;
    if (why) return toast.error(t.markup(why, { link: (words) => words }));
    setAsking(true);
    setParams({ view: !wide ? 'chat' : view === 'page' ? 'split' : view, thread: null, message: null });
    try {
      // The agents read the page on the server: it must be up to date before they are summoned.
      await body.current?.flush();
      await send.mutateAsync({ text: `<@${ALL_AGENTS}> ${text}` });
    } catch {
      // Sending already shows its error.
    }
    setAsking(false);
  };

  const title = (problem ? titleOf(problem) : known?.title) || c('untitled');
  const loaded = !!problem;
  const opened = useRef(false);
  const chatVisible = loaded && !problem.archivedAt && tabVisible && view !== 'page';
  useEffect(() => {
    if (!chatVisible || (opened.current && !unread)) return;
    opened.current = true;
    markRead(qc, id);
  }, [chatVisible, unread, qc, id]);

  // The page on screen reads "assigned this problem to you"; a thread on screen reads its own. Including those that
  // arrive in the meantime.
  const { data: notes } = useNotifications();
  const { mutate: readNotes } = useMarkNotifications();
  const onScreen = (n: Notification) =>
    n.kind === 'assigned' ? n.problemId === id : chatVisible && !!thread && n.threadId === thread;
  const seen =
    loaded && tabVisible
      ? notes
          ?.filter((n) => !n.readAt && onScreen(n))
          .map((n) => n.id)
          .join()
      : '';
  useEffect(() => {
    if (seen) readNotes({ ids: seen.split(',') });
  }, [seen, readNotes]);

  const missing = error instanceof ApiError && error.status === 404;
  if (missing || (error && !problem)) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <TopBar
          crumbs={[
            { label: t('problems'), href: listHref() },
            { label: missing ? t('missing.title') : t('loadFailed') },
          ]}
        />
        <div className="flex flex-1 items-center justify-center pb-24">
          {missing ? (
            <Empty
              page
              title={t('missing.title')}
              action={
                <Button variant="primary" onClick={() => navigate('/')}>
                  {t('missing.action')}
                </Button>
              }
            >
              {t('missing.text')}
            </Empty>
          ) : (
            <Empty
              page
              title={t('loadFailed')}
              action={
                <Button loading={isFetching} onClick={() => refetch()}>
                  {c('retry')}
                </Button>
              }
            >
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
          { label: t('problems'), href: listHref() },
          ...(known ? [{ label: title, icon: <ProblemIcon icon={known.icon} size={16} /> }] : []),
        ]}
      >
        {problem && <SaveNote state={saveState} onRetry={() => void body.current?.flush()} />}
        {wide && <ViewSwitch view={view} dot={unread && view === 'page'} onChange={choose} />}
        {/* The room of its buttons is kept: the view switch does not move when they arrive. */}
        {known ? <PageActions problem={known} /> : <div className="w-[92px] max-sm:w-[60px]" />}
      </TopBar>
      {problem?.archivedAt && <ArchivedBar problem={problem} />}
      {!wide && <ViewSwitch tabs view={view} dot={unread && view === 'page'} onChange={choose} />}
      <Panes
        view={view}
        wide={wide}
        page={
          <div ref={scroll} className="h-full overflow-x-hidden overflow-y-auto">
            {known ? (
              <ProblemDocument
                known={known}
                problem={problem}
                body={body}
                asking={asking}
                onAsk={ask}
                onState={setSaveState}
              />
            ) : (
              <ProblemSkeleton />
            )}
          </div>
        }
        chat={
          // Not in the list, it is probably archived: no message field until the page says otherwise.
          <ReadOnly value={known ? !!known.archivedAt : !!all}>
            <Chat
              problemId={id}
              threadId={thread}
              onThread={showThread}
              layout={wide && view === 'chat' ? 'full' : 'panel'}
              focusMessageId={focusMessage}
            />
          </ReadOnly>
        }
      />
    </div>
  );
}

/** An archived problem can be read, in its page and its conversation. Nothing changes until it is restored. */
function ArchivedBar({ problem: p }: { problem: ProblemSummary }) {
  const t = useT('problem');
  const { data: me } = useMe();
  const shell = useT('shell');
  const restore = useRestoreProblem();
  const allowed = me?.role === 'admin' || p.createdBy === me?.id;
  return (
    <div
      role="status"
      className="flex min-h-10 shrink-0 animate-fade flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-line bg-wash px-3 py-1.5"
    >
      <p className="flex items-center gap-2">
        <ArchiveIcon size={16} weight="fill" className="shrink-0 text-soft" />{' '}
        {t(allowed ? 'archived.mine' : 'archived.others')}
      </p>
      {allowed && (
        <Button
          size="sm"
          loading={restore.isPending}
          onClick={() => restore.mutate(p.id, { onSuccess: () => toast.ok(shell('restored')) })}
        >
          {t('archived.restore')}
        </Button>
      )}
    </div>
  );
}

function SaveNote({ state, onRetry }: { state: SaveState | null; onRetry: () => void }) {
  const t = useT('problem');
  if (state === 'failed')
    return (
      <button
        type="button"
        onClick={onRetry}
        className="h-7 shrink-0 rounded-md px-1.5 text-[13px] text-red hover:bg-red-wash pointer-coarse:h-10"
      >
        {t('save.failed')}
      </button>
    );
  if (state === 'conflict' || state === 'refused')
    return <span className="shrink-0 px-1.5 text-[13px] text-red">{t('save.conflict')}</span>;
  return (
    state && (
      <span className="shrink-0 px-1.5 text-[13px] text-faint max-sm:hidden">
        {state === 'saving' ? t('save.saving') : t('save.saved')}
      </span>
    )
  );
}

/** Three views on a large screen, two tabs below 1100 px. */
function ViewSwitch({
  view,
  tabs,
  dot,
  onChange,
}: {
  view: View;
  tabs?: boolean;
  dot: boolean;
  onChange: (v: View) => void;
}) {
  const t = useT('problem');
  return (
    <div
      role="group"
      aria-label={t('view.label')}
      className={
        tabs
          ? 'flex h-10 shrink-0 border-b border-line px-2'
          : 'mx-1 flex h-7 shrink-0 items-center rounded-md bg-hover p-0.5'
      }
    >
      {VIEWS.filter((v) => !tabs || v !== 'split').map((v) => {
        const on = v === view;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(v)}
            className={cn(
              'relative inline-flex items-center justify-center gap-1.5 font-[550] transition-colors duration-150',
              tabs
                ? 'flex-1 text-sm'
                : 'h-6 rounded px-2 text-[13px] pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2',
              on ? 'text-ink' : 'text-soft hover:text-ink',
              on && !tabs && 'bg-paper shadow-[0_0_0_1px_var(--color-line-strong)]',
              on && tabs && 'after:absolute after:inset-x-4 after:-bottom-px after:h-0.5 after:bg-ink',
            )}
          >
            {t(`view.${v}`)}
            {dot && v === 'chat' && (
              <span role="img" aria-label={t('view.newMessages')} className="size-2 rounded-full bg-blue" />
            )}
          </button>
        );
      })}
    </div>
  );
}

function PageActions({ problem: p }: { problem: ProblemSummary }) {
  const t = useT('problem');
  const favorite = useFavorite();
  const { create } = useNewProblem();
  const { data: me } = useMe();
  const canArchive = me?.role === 'admin' || p.createdBy === me?.id;
  const [confirming, setConfirming] = useState(false);
  const copy = () => copyAndSay(`${location.origin}/p/${p.id}`);

  return (
    <>
      {!p.archivedAt && (
        <IconButton
          label={p.favorite ? t('menu.unfavorite') : t('menu.favorite')}
          onClick={() => favorite.mutate({ id: p.id, on: !p.favorite })}
        >
          <StarIcon
            size={18}
            weight={p.favorite ? 'fill' : 'bold'}
            className={p.favorite ? 'text-[#e0a526]' : undefined}
          />
        </IconButton>
      )}
      <IconButton label={t('menu.copyLink')} className="max-sm:hidden" onClick={() => void copy()}>
        <LinkIcon size={18} weight="bold" />
      </IconButton>
      <Menu
        align="end"
        trigger={
          <IconButton label={t('menu.more')}>
            <DotsThreeIcon size={18} weight="bold" />
          </IconButton>
        }
      >
        <MenuItem icon={<LinkIcon size={16} weight="bold" />} onSelect={() => void copy()}>
          {t('menu.copyLink')}
        </MenuItem>
        <MenuItem icon={<PlusIcon size={16} weight="bold" />} onSelect={() => create()}>
          {t('menu.new')}
        </MenuItem>
        {!p.archivedAt && <MenuSeparator />}
        {!p.archivedAt && (
          <MenuItem
            danger={canArchive}
            disabled={!canArchive}
            hint={canArchive ? undefined : t('authorOnly')}
            icon={<ArchiveIcon size={16} weight="fill" />}
            onSelect={() => setConfirming(true)}
          >
            {t('menu.archive')}
          </MenuItem>
        )}
      </Menu>
      <ArchiveDialog problem={p} open={confirming} onOpenChange={setConfirming} />
    </>
  );
}

const SLIDE = 'transition-[transform,visibility] duration-[240ms] ease-out';
const MOVE = { duration: 240, easing: `cubic-bezier(${EASE})` };

/** Page and chat stay mounted in every view: the chat slides over the page, drafts survive. */
function Panes({ view, wide, page, chat }: { view: View; wide: boolean; page: ReactNode; chat: ReactNode }) {
  const t = useT('problem');
  const box = useRef<HTMLDivElement>(null);
  const pageSide = useRef<HTMLElement>(null);
  const chatSide = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(DEFAULT);
  // The side that leaves keeps its width until it is gone.
  const [{ from, to }, setMove] = useState({ from: view, to: view });
  if (view !== to) setMove({ from: to, to: view });
  const pageNarrow = wide && (view === 'split' || (view === 'chat' && from === 'split'));
  const chatNarrow = wide && (view === 'split' || (view === 'page' && from !== 'chat'));
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a change of view moves anything, not a new width.
  useLayoutEffect(() => {
    if (!wide || from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const full = box.current!.offsetWidth;
    const start = slide(from, to, full, fit(width));
    if (start.page)
      pageSide.current!.animate([{ transform: `translateX(${start.page}px)` }, { transform: 'none' }], MOVE);
    if (start.chat)
      chatSide.current!.animate([{ transform: `translateX(${start.chat}px)` }, { transform: 'none' }], MOVE);
    if (from === 'chat' && to === 'split') chatSide.current!.animate([{ opacity: 0 }, { opacity: 1 }], MOVE);
  }, [from, to]);
  // Before the first paint, so that nobody sees the column change width.
  useLayoutEffect(() => {
    const saved = local.read(WIDTH_KEY, 0);
    if (saved) setWidth(clamp(saved));
  }, []);

  const commit = (w: number) => {
    setWidth(w);
    local.write(WIDTH_KEY, w);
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
    // During the gesture only the CSS variable moves: neither the page nor the chat renders again.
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

  // Width on screen: the window can be too narrow for the remembered one.
  const fit = (w: number) => clamp(Math.min(w, box.current!.offsetWidth - MIN));
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 80 : 20;
    const next = { ArrowLeft: fit(width) + step, ArrowRight: fit(width) - step, Home: MIN, End: MAX }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    commit(fit(next));
  };

  return (
    <div
      ref={box}
      style={{ '--chat': `${width}px` } as CSSProperties}
      className={cn(
        'relative min-h-0 flex-1 overflow-clip border-line data-[dragging]:cursor-col-resize data-[dragging]:select-none',
        wide && 'border-t',
      )}
    >
      <section
        ref={pageSide}
        aria-label={t('view.page')}
        inert={view === 'chat'}
        style={{
          width: pageNarrow ? `calc(100% - ${CHAT_WIDTH})` : '100%',
          visibility: view === 'chat' ? 'hidden' : 'visible',
        }}
        className={cn('absolute inset-y-0 left-0', SLIDE)}
      >
        {page}
      </section>
      <section
        ref={chatSide}
        aria-label={t('view.chat')}
        inert={view === 'page'}
        style={{
          width: chatNarrow ? CHAT_WIDTH : '100%',
          transform: view === 'page' ? 'translateX(100%)' : 'none',
          visibility: view === 'page' ? 'hidden' : 'visible',
        }}
        className={cn(
          'absolute inset-y-0 right-0 border-l bg-paper',
          wide && view !== 'chat' ? 'border-line' : 'border-transparent',
          SLIDE,
        )}
      >
        {wide && view === 'split' && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={t('view.chatWidth')}
            aria-valuemin={MIN}
            aria-valuemax={MAX}
            aria-valuenow={width}
            onPointerDown={onPointerDown}
            // The value read aloud starts from what is seen, without changing the remembered width.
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
