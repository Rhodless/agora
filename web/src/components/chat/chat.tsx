'use client';

import { useQueryClient } from '@tanstack/react-query';
import { type RefObject, use, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { Empty, Skeleton } from '@/components/ui/display';
import { toast } from '@/components/ui/toast';
import { loadOlder, useAgents, useMessages, useProblem, useSendMessage } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { local } from '@/lib/storage';
import { ALL_AGENTS, MESSAGE_PAGE, type Message } from '@/lib/types';
import { MessagesSkeleton, ReadOnly } from './bits';
import { Rows, Scroller } from './message-list';
import { ChatFooter, ThreadPanel } from './thread-panel';

// Caret at the end of a text being written, including at the end of a list.
const CARET = `.writing .prose > :not(ul, ol, pre, table):last-child::after, .writing .prose > :is(ul, ol):last-child > li:last-child::after {
  content: ''; display: inline-block; width: 2px; height: 1em; margin-left: 3px; vertical-align: -0.15em; background: var(--color-ink); animation: agora-caret 1s steps(2, jump-none) infinite;
}
@keyframes agora-caret { to { opacity: 0; } }`;

/** Under this, a 420 px thread next to the conversation would make it unreadable: it goes over it. */
const SIDE_BY_SIDE = 860;

export function Chat({
  problemId,
  threadId,
  onThread,
  layout,
  focusMessageId = null,
}: {
  problemId: string;
  threadId: string | null;
  onThread: (id: string | null) => void;
  layout: 'panel' | 'full';
  focusMessageId?: string | null;
}) {
  const t = useT('chat');
  const box = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setNarrow(el.clientWidth < SIDE_BY_SIDE);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const overlay = layout === 'panel' || narrow;

  // A link to a reply aims at two places: the reply in its thread, and the root of the thread in the conversation.
  // Once the message is reached, its id leaves the address: the same link then works a second time.
  const [target, setTarget] = useState<{ main: { id: string }; thread: string | null; message: { id: string } } | null>(
    null,
  );
  const [asked, setAsked] = useState<string | null>(null);
  if (focusMessageId !== asked) {
    setAsked(focusMessageId);
    if (focusMessageId)
      setTarget({ main: { id: threadId ?? focusMessageId }, thread: threadId, message: { id: focusMessageId } });
  }
  const search = focusMessageId
    ? {
        onFound: () => onThread(threadId),
        onLost: () => {
          setTarget(null);
          onThread(threadId);
          toast.error(t('messageGone'));
        },
      }
    : undefined;

  // Stable function: a parent that creates a new one on each render must not redraw every row.
  const parent = useRef(onThread);
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => void (parent.current = onThread));
  const go = useCallback((id: string | null) => {
    // From the keyboard, the pressed button goes away with the action bar: focus will return to the message row.
    const el = document.activeElement;
    if (id) opener.current = (el?.matches(':focus-visible') && el.closest('[data-message]')) || el;
    setTarget(null);
    parent.current(id);
  }, []);

  // The thread stays drawn while the panel closes.
  const [shown, setShown] = useState(threadId);
  if (threadId && threadId !== shown) setShown(threadId);
  const wasOpen = useRef(!!threadId);
  useEffect(() => {
    if (wasOpen.current && !threadId && opener.current instanceof HTMLElement)
      opener.current.focus({ preventScroll: true });
    wasOpen.current = !!threadId;
  }, [threadId]);

  useEffect(() => {
    if (!threadId) return;
    // An open menu or dialog takes Escape (preventDefault): the thread only closes after it.
    // In the page view, the chat is mounted but inert: Escape is not for it.
    const onKey = (e: KeyboardEvent) =>
      e.key === 'Escape' && !e.defaultPrevented && !box.current?.closest('[inert]') && go(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [threadId, go]);

  return (
    <div ref={box} className="relative flex h-full min-h-0 w-full overflow-clip bg-paper">
      <style href="agora-caret" precedence="medium">
        {CARET}
      </style>
      <div className="@container h-full min-w-0 flex-1" inert={overlay && !!threadId}>
        <Conversation
          key={problemId}
          problemId={problemId}
          layout={layout}
          focus={target?.main ?? null}
          {...(!target?.thread && search)}
          onThread={go}
        />
      </div>
      <div
        className={cn(
          'h-full shrink-0 transition-[width] duration-[240ms] ease-out',
          !overlay && threadId ? 'w-[420px]' : 'w-0',
        )}
      >
        <aside
          inert={!threadId}
          onTransitionEnd={(e) =>
            e.target === e.currentTarget && e.propertyName === 'visibility' && !threadId && setShown(null)
          }
          className={cn(
            '@container h-full bg-paper transition-[translate,visibility] ease-out',
            overlay ? 'absolute inset-0 z-20' : 'w-[420px] border-l border-line',
            threadId ? 'visible [transition-duration:240ms,0s]' : 'invisible duration-[240ms]',
            overlay && !threadId && 'translate-x-full',
          )}
        >
          {shown && (
            <ThreadPanel
              key={shown}
              problemId={problemId}
              rootId={shown}
              overlay={overlay}
              focus={target && target.thread === shown ? target.message : null}
              {...search}
              onThread={go}
            />
          )}
        </aside>
      </div>
    </div>
  );
}

/* ---------- Main conversation ---------- */

function Conversation({
  problemId,
  layout,
  focus,
  onFound,
  onLost,
  onThread,
}: {
  problemId: string;
  layout: 'panel' | 'full';
  focus: { id: string } | null;
  onFound?: () => void;
  onLost?: () => void;
  onThread: (id: string | null) => void;
}) {
  const t = useT('chat');
  const common = useT('common');
  const qc = useQueryClient();
  const { data: messages, error, isFetching, refetch } = useMessages(problemId);
  const box = useRef<HTMLElement>(null);
  const news = useNews(problemId, messages, box);
  const [oldest, setOldest] = useState<string | null>(null);
  const [olderFailed, setOlderFailed] = useState(false);
  const loading = useRef(false);

  const older = async () => {
    if (loading.current) return;
    loading.current = true;
    setOlderFailed(false);
    const first = messages?.[0]?.id ?? null;
    try {
      if (!(await loadOlder(qc, problemId))) setOldest(first);
    } catch {
      setOlderFailed(true);
    } finally {
      loading.current = false;
    }
  };

  // The panel is never wider than 720 px: keeping the limit in every view avoids a jump when switching.
  const width = 'mx-auto w-full max-w-[880px]';
  // Kept once and for all: a deleted message would bring the list back under a full page.
  const [paged, setPaged] = useState(false);
  if (!paged && messages && messages.length >= MESSAGE_PAGE) setPaged(true);
  const more = paged && !!messages?.length && messages[0]?.id !== oldest;

  useEffect(() => {
    if (focus && messages && !isFetching && !more && !messages.some((m) => m.id === focus.id)) onLost?.();
  });

  return (
    <section ref={box} aria-label={t('conversation')} className="flex h-full min-h-0 flex-col">
      {messages?.length ? (
        <Scroller
          messages={messages}
          focus={focus}
          onFound={onFound}
          more={more}
          onOlder={() => void (olderFailed || older())}
          className={cn('flex min-h-full flex-col justify-end pt-5 pb-2', width)}
        >
          {(flash) => (
            <>
              {more &&
                (olderFailed ? (
                  <p className="flex min-h-12 items-center justify-center gap-2 px-4 text-sm text-soft">
                    {t('olderFailed')}
                    <Button size="sm" onClick={() => void older()}>
                      {common('retry')}
                    </Button>
                  </p>
                ) : (
                  <div role="status" aria-label={t('loadingOlder')} className="flex h-12 items-center gap-2.5 px-4">
                    <Skeleton className="size-9 shrink-0" />
                    <Skeleton className="h-3.5 w-3/5" />
                  </div>
                ))}
              <Rows messages={messages} news={news} flash={flash} onThread={onThread} />
            </>
          )}
        </Scroller>
      ) : (
        <div className={cn('min-h-0 flex-1 overflow-y-auto', width)}>
          {messages ? (
            <Starters problemId={problemId} />
          ) : error ? (
            <Empty
              title={t('openFailed')}
              action={
                <Button variant="primary" loading={isFetching} onClick={() => void refetch()}>
                  {common('retry')}
                </Button>
              }
            >
              {error.message}
            </Empty>
          ) : (
            <div className="flex h-full flex-col justify-end overflow-hidden">
              <MessagesSkeleton rows={6} />
            </div>
          )}
        </div>
      )}
      <div className={cn('shrink-0', width)}>
        <ChatFooter problemId={problemId} threadId={null} placeholder={t('write')} autoFocus={layout === 'full'} />
      </div>
    </section>
  );
}

/**
 * What arrived while the conversation was not on screen: page closed, view without chat, or another tab.
 * A message received before one's eyes is not "new".
 * ponytail: this mark lives in the browser and does not follow from one computer to the next. Have the API return it if
 * that is missed.
 */
function useNews(problemId: string, messages: Message[] | undefined, box: RefObject<HTMLElement | null>) {
  const [news, setNews] = useState<{ from: number; to: number } | null>(null);
  const [visible, setVisible] = useState(false);
  const away = useRef(true);
  const latest = messages?.at(-1)?.createdAt ?? 0;

  useEffect(() => {
    let shown = false;
    const update = () => setVisible(shown && !document.hidden);
    const io = new IntersectionObserver((e) => ((shown = e.at(-1)!.isIntersecting), update()));
    io.observe(box.current!);
    document.addEventListener('visibilitychange', update);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [box]);

  useLayoutEffect(() => {
    if (!visible || !latest) return void (away.current = true);
    const key = `seen:${problemId}`;
    const from = local.read(key, 0);
    if (away.current && from && latest > from) setNews({ from, to: latest });
    away.current = false;
    local.write(key, latest);
  }, [visible, latest, problemId]);
  return news;
}

/* ---------- Empty conversation ---------- */

function Starters({ problemId }: { problemId: string }) {
  const t = useT('chat');
  const { data: problem } = useProblem(problemId);
  const { data: agents } = useAgents();
  const send = useSendMessage(problemId);
  const readOnly = use(ReadOnly);
  const on = agents?.filter((a) => a.enabled && !a.deleted) ?? [];
  const ready = on.filter((a) => a.available);
  const title = problem?.title.trim() ?? '';
  const [first, second = first] = ready;

  const starters = first &&
    second && [
      {
        label: t('start.opinion', { name: first.name }),
        text: t('start.opinionText', { mention: `<@${first.id}>`, title }),
      },
      ready.length > 1
        ? { label: t('start.debate'), text: t('start.debateText', { mention: `<@${ALL_AGENTS}>`, title }) }
        : {
            label: t('start.compare', { name: first.name }),
            text: t('start.compareText', { mention: `<@${first.id}>`, title }),
          },
      {
        label: t('start.blindSpots', { name: second.name }),
        text: t('start.blindSpotsText', { mention: `<@${second.id}>`, title }),
      },
    ];

  if (readOnly) return <Empty title={t('noMessages')} />;
  return (
    <div className="flex min-h-full flex-col justify-end px-4 pt-8 pb-2">
      <p className="text-[17px] font-semibold">{t('start.title')}</p>
      <p className="mt-1 max-w-prose text-sm text-soft">{t('start.intro')}</p>
      {!agents || !problem ? (
        <div className="mt-4 space-y-2">
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
          <Skeleton className="h-10" />
        </div>
      ) : !starters ? (
        <p className="mt-4 text-sm text-soft">
          {t.rich(on.length ? 'start.noneReady' : 'start.noAgent', {
            link: (words) => (
              <Link href="/settings/agents" className="font-[550] text-blue-ink underline underline-offset-2">
                {words}
              </Link>
            ),
          })}
        </p>
      ) : (
        <>
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {starters.map((s) => (
              <li key={s.label}>
                <button
                  type="button"
                  disabled={!title || send.isPending}
                  onClick={() => send.mutate({ text: s.text })}
                  className="flex min-h-10 w-full items-center px-2 py-2 text-left text-sm font-[550] transition-colors duration-100 hover:bg-hover active:bg-active disabled:text-faint disabled:hover:bg-transparent"
                >
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
          {!title && <p className="mt-2 text-[13px] text-soft">{t('start.needsTitle')}</p>}
        </>
      )}
      <p className="mt-3 text-[13px] text-soft">{t('start.privacy')}</p>
    </div>
  );
}
