'use client';

import { CheckIcon, ChecksIcon, TrayIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import { useRef } from 'react';
import { ProblemIcon } from '@/components/problems/pickers';
import { messageHref } from '@/components/shell/links';
import { TopBar } from '@/components/shell/topbar';
import { Button, IconButton } from '@/components/ui/controls';
import { ActorAvatar, Empty, Skeleton } from '@/components/ui/display';
import { useDirectory, useMarkNotifications, useNotifications, useUsers } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useDates, useT } from '@/lib/i18n';
import { Link, navigate, useSearchParams } from '@/lib/router';
import type { Notification } from '@/lib/types';

const FILTERS = ['unread', 'all'] as const;

export function Inbox() {
  const t = useT('shell');
  const words = useT('common');
  const dates = useDates();
  const { data, isPending, error, refetch, isFetching } = useNotifications();
  const users = useUsers();
  const markAll = useMarkNotifications();
  // In the address: going back from a notification finds the same list.
  const filter = useSearchParams().get('show') === 'all' ? 'all' : 'unread';
  const setFilter = (f: typeof filter) => navigate(f === 'all' ? '/inbox?show=all' : '/inbox', { replace: true });

  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  const filters = useRef<HTMLDivElement>(null);
  // The button that was pressed goes away: the focus moves on to the next row, or to the filters once there is none.
  const passFocus = (row?: HTMLElement | null) => {
    const rows = row ? [...row.parentElement!.querySelectorAll<HTMLElement>(':scope > li:has(a)')] : [];
    const i = rows.indexOf(row!);
    const next = filter === 'all' ? row : (rows[i + 1] ?? rows[i - 1]);
    (next?.querySelector('a') ?? filters.current?.querySelector('button'))?.focus({ preventScroll: true });
  };
  const list = data?.filter((n) => filter === 'all' || !n.readAt) ?? [];
  // One flat list, days included: a row that leaves pulls the rest up without a jump.
  const entries = list.flatMap((n, i) => {
    const day = dates.day(n.createdAt);
    const before = list[i - 1];
    return before && dates.day(before.createdAt) === day
      ? [{ key: n.id, n }]
      : [
          { key: day, day },
          { key: n.id, n },
        ];
  }) as ({ key: string; day: string; n?: undefined } | { key: string; n: Notification; day?: undefined })[];

  return (
    <>
      <TopBar crumbs={[{ label: t('inbox'), icon: <TrayIcon size={16} weight="fill" /> }]}>
        {unread > 0 && (
          <Button
            size="sm"
            variant="ghost"
            loading={markAll.isPending}
            // On a phone the title needs the room.
            className="max-sm:px-1"
            onClick={() => (passFocus(), markAll.mutate({ ids: null }))}
          >
            <ChecksIcon size={14} weight="bold" className="max-sm:hidden" />
            {t('inboxPage.markAll')}
          </Button>
        )}
      </TopBar>
      <div className="mx-auto w-full max-w-[720px] px-3 pt-6 pb-20 sm:px-6 md:pt-10">
        <h1 className="px-2 text-[28px] leading-tight font-[700] tracking-[-0.015em] md:text-[32px]">{t('inbox')}</h1>
        <div ref={filters} className="mx-2 mt-4 flex gap-1 border-b border-line *:first:-ml-2">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'relative mb-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-sm transition-colors duration-100 hover:bg-hover pointer-coarse:h-10',
                filter === f
                  ? 'font-[550] text-ink after:absolute after:inset-x-2 after:-bottom-[5px] after:h-0.5 after:bg-ink'
                  : 'text-soft hover:text-ink',
              )}
            >
              {t(`inboxPage.${f}`)}
              {f === 'unread' && unread > 0 && <span className="text-xs text-soft tabular-nums">{unread}</span>}
            </button>
          ))}
        </div>

        {isPending || users.isPending ? (
          <InboxSkeleton label={t('inboxPage.loading')} />
        ) : error && !data ? (
          <div role="alert">
            <Empty
              title={t('inboxPage.failed')}
              action={
                <Button loading={isFetching} onClick={() => void refetch()}>
                  {words('retry')}
                </Button>
              }
            >
              {error.message}
            </Empty>
          </div>
        ) : !list.length ? (
          <div className="animate-fade">
            {data?.length ? (
              <Empty
                title={t('inboxPage.allRead')}
                action={<Button onClick={() => setFilter('all')}>{t('inboxPage.seeAll')}</Button>}
              />
            ) : (
              <Empty title={t('inboxPage.empty')}>{t('inboxPage.emptyText')}</Empty>
            )}
          </div>
        ) : (
          <ul key={filter} className="animate-fade pt-2">
            <AnimatePresence initial={false}>
              {entries.map((e) => (
                <motion.li key={e.key} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  {e.n ? (
                    <NotificationRow n={e.n} onMark={passFocus} />
                  ) : (
                    <h2 className="px-2 pt-4 pb-1 text-xs font-[550] text-faint">{e.day}</h2>
                  )}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </div>
    </>
  );
}

function NotificationRow({ n, onMark }: { n: Notification; onMark: (row: HTMLElement | null) => void }) {
  const t = useT('shell');
  const words = useT('common');
  const dates = useDates();
  const { name } = useDirectory();
  const mark = useMarkNotifications();
  const read = () => !n.readAt && mark.mutate({ ids: [n.id] });
  // Under a day heading the time is enough.
  const ago = dates.day(n.createdAt) === dates.day(Date.now()) ? dates.ago(n.createdAt) : dates.time(n.createdAt);
  const sentence = t.rich(`inboxPage.${n.kind}`, {
    name: name(n.actorId),
    title: n.problemTitle || words('untitled'),
    b: (who) => <strong className="font-semibold">{who}</strong>,
    place: (title) => (
      <span className="font-semibold">
        {n.problemIcon && (
          <span className="mr-1 inline-flex align-[-1px]">
            <ProblemIcon icon={n.problemIcon} size={14} />
          </span>
        )}
        {title}
      </span>
    ),
  });

  return (
    <div className="group relative rounded-md transition-colors duration-100 hover:bg-hover">
      <Link
        href={messageHref(n.problemId, n.messageId, n.threadId)}
        onClick={read}
        className="flex gap-3 rounded-md py-2.5 pr-3 pl-5 focus-visible:-outline-offset-2"
      >
        {!n.readAt && (
          <span className="absolute top-[21px] left-1.5 size-2 rounded-full bg-blue">
            <span className="sr-only">{t('inboxPage.unread')}</span>
          </span>
        )}
        <ActorAvatar kind={n.actorKind} id={n.actorId} size={28} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className={cn('block text-sm wrap-anywhere', n.readAt && 'text-soft')}>{sentence}</span>
          {n.preview && n.kind !== 'assigned' && (
            <span className="mt-0.5 line-clamp-2 text-[13px] wrap-anywhere text-soft">{n.preview}</span>
          )}
        </span>
        <time
          dateTime={new Date(n.createdAt).toISOString()}
          className={cn(
            'shrink-0 pt-0.5 text-xs text-faint',
            !n.readAt && 'group-hover:invisible group-has-[button:focus-visible]:invisible',
          )}
        >
          {ago}
        </time>
      </Link>
      {!n.readAt && (
        <IconButton
          label={t('inboxPage.mark')}
          disabled={mark.isPending}
          onClick={(e) => (onMark(e.currentTarget.closest('li')), read())}
          className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 hover:bg-active focus-visible:opacity-100 pointer-coarse:hidden"
        >
          <CheckIcon size={14} weight="bold" />
        </IconButton>
      )}
    </div>
  );
}

const InboxSkeleton = ({ label }: { label: string }) => (
  <div role="status" aria-label={label} className="pt-2">
    <div className="px-2 pt-4 pb-2">
      <Skeleton className="h-3 w-20" />
    </div>
    {[56, 68, 48, 62, 52].map((w) => (
      <div key={w} className="flex gap-3 py-2.5 pr-3 pl-5">
        <Skeleton className="mt-0.5 size-7 shrink-0" />
        <div className="flex-1 pt-1">
          <div style={{ width: `${w}%` }}>
            <Skeleton className="h-3.5" />
          </div>
          <div style={{ width: `${w + 20}%` }}>
            <Skeleton className="mt-2 h-3" />
          </div>
        </div>
        <Skeleton className="mt-1 h-3 w-10 shrink-0" />
      </div>
    ))}
  </div>
);
