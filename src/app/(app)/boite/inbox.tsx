'use client';

import { CheckIcon, ChecksIcon, TrayIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion } from 'motion/react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { ProblemIcon } from '@/components/problems/pickers';
import { messageHref } from '@/components/shell/links';
import { TopBar } from '@/components/shell/topbar';
import { Button, IconButton } from '@/components/ui/controls';
import { ActorAvatar, Empty, Skeleton } from '@/components/ui/display';
import { useDirectory, useMarkNotifications, useNotifications, useUsers } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { formatAgo, formatDay, formatTime } from '@/lib/labels';
import type { Notification } from '@/lib/types';

const FILTERS = [
  { id: 'non-lues', label: 'Non lues' },
  { id: 'toutes', label: 'Toutes' },
] as const;

export function Inbox() {
  const { data, isPending, error, refetch, isFetching } = useNotifications();
  const users = useUsers();
  const markAll = useMarkNotifications();
  // Dans l'adresse : le retour arrière depuis une notification retrouve la même liste.
  const filter = useSearchParams().get('voir') === 'toutes' ? 'toutes' : 'non-lues';
  const setFilter = (f: typeof filter) => history.replaceState(null, '', f === 'toutes' ? '/boite?voir=toutes' : '/boite');

  const unread = data?.filter((n) => !n.readAt).length ?? 0;
  const list = data?.filter((n) => filter === 'toutes' || !n.readAt) ?? [];
  // Une seule liste à plat, jours compris : une ligne qui part entraîne le reste sans saut.
  const entries = list.flatMap((n, i) => {
    const day = formatDay(n.createdAt);
    return i && formatDay(list[i - 1].createdAt) === day ? [{ key: n.id, n }] : [{ key: day, day }, { key: n.id, n }];
  }) as ({ key: string; day: string; n?: undefined } | { key: string; n: Notification; day?: undefined })[];

  return (
    <>
      <TopBar crumbs={[{ label: 'Boîte de réception', icon: <TrayIcon size={16} weight="fill" /> }]}>
        {unread > 0 && (
          <Button size="sm" variant="ghost" loading={markAll.isPending} onClick={() => markAll.mutate({})}>
            <ChecksIcon size={14} weight="bold" />
            Tout marquer comme lu
          </Button>
        )}
      </TopBar>
      <main className="mx-auto w-full max-w-[720px] px-3 pt-4 pb-20 sm:px-6 md:pt-8">
        <h1 className="px-2 text-[28px] leading-tight font-[700] tracking-[-0.015em] md:text-[32px]">Boîte de réception</h1>
        <div className="mx-2 mt-4 flex gap-1 border-b border-line">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cn(
                'relative mb-1 flex h-7 items-center gap-1.5 rounded-md px-2 text-sm transition-colors duration-100 hover:bg-hover pointer-coarse:h-10',
                filter === f.id
                  ? 'font-[550] text-ink after:absolute after:inset-x-2 after:-bottom-[5px] after:h-0.5 after:bg-ink'
                  : 'text-soft hover:text-ink',
              )}
            >
              {f.label}
              {f.id === 'non-lues' && unread > 0 && <span className="text-xs text-soft tabular-nums">{unread}</span>}
            </button>
          ))}
        </div>

        {isPending || users.isPending ? (
          <Loading />
        ) : error && !data ? (
          <div role="alert">
            <Empty title="Vos notifications n’ont pas pu être chargées" action={<Button loading={isFetching} onClick={() => void refetch()}>Réessayer</Button>}>
              {error.message}
            </Empty>
          </div>
        ) : !list.length ? (
          <div className="animate-fade">
            {data?.length ? (
              <Empty title="Vous avez tout lu" action={<Button onClick={() => setFilter('toutes')}>Voir toutes les notifications</Button>} />
            ) : (
              <Empty title="Aucune notification">Une mention, une réponse dans un de vos fils ou la fin d’un débat s’affichera ici.</Empty>
            )}
          </div>
        ) : (
          <ul key={filter} className="animate-fade pt-2">
            <AnimatePresence initial={false}>
              {entries.map((e) => (
                <motion.li key={e.key} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                  {e.n ? <Row n={e.n} /> : <h2 className="px-2 pt-4 pb-1 text-xs font-[550] text-faint">{e.day}</h2>}
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </main>
    </>
  );
}

function Row({ n }: { n: Notification }) {
  const { name } = useDirectory();
  const mark = useMarkNotifications();
  const read = () => !n.readAt && mark.mutate({ ids: [n.id] });
  const ago = formatDay(n.createdAt) === 'Aujourd’hui' ? formatAgo(n.createdAt) : formatTime(n.createdAt);

  const who = <strong className="font-semibold">{n.actorId === 'agents' ? 'Les agents' : name(n.actorId)}</strong>;
  const verb = n.actorId === 'agents' ? 'ont' : 'a';
  const where = (
    <span className="font-semibold">
      {n.problemIcon && <span className="mr-0.5 inline-flex align-[-1px]"><ProblemIcon icon={n.problemIcon} size={14} /></span>}
      {n.problemTitle || 'Sans titre'}
    </span>
  );
  const sentence: Record<Notification['kind'], ReactNode> = {
    mention: <>{who} vous {verb} mentionné dans {where}</>,
    reply: <>{who} {verb} répondu dans un fil de {where}</>,
    answer: <>{who} {verb} répondu dans {where}</>,
    debate: <>Le débat est terminé dans {where}</>,
    assigned: <>{who} vous {verb} confié {where}</>,
  };

  return (
    <div className="group relative rounded-md transition-colors duration-100 hover:bg-hover">
      <Link href={messageHref(n.problemId, n.messageId, n.threadId)} onClick={read} className="flex gap-3 rounded-md py-2.5 pr-3 pl-5 focus-visible:-outline-offset-2">
        {!n.readAt && <span className="absolute top-[21px] left-1.5 size-2 rounded-full bg-blue"><span className="sr-only">Non lue</span></span>}
        <ActorAvatar kind={n.actorKind} id={n.actorId} size={28} className="mt-0.5" />
        <span className="min-w-0 flex-1">
          <span className={cn('block text-sm wrap-anywhere', n.readAt && 'text-soft')}>{sentence[n.kind]}</span>
          {n.preview && n.kind !== 'assigned' && <span className="mt-0.5 line-clamp-2 text-[13px] wrap-anywhere text-soft">{n.preview}</span>}
        </span>
        <time dateTime={new Date(n.createdAt).toISOString()} className={cn('shrink-0 pt-0.5 text-xs text-faint', !n.readAt && 'group-hover:invisible group-has-[button:focus-visible]:invisible')}>{ago}</time>
      </Link>
      {!n.readAt && (
        <IconButton
          label="Marquer comme lu"
          disabled={mark.isPending}
          onClick={read}
          className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 hover:bg-active focus-visible:opacity-100 pointer-coarse:hidden"
        >
          <CheckIcon size={14} weight="bold" />
        </IconButton>
      )}
    </div>
  );
}

const Loading = () => (
  <div role="status" aria-label="Chargement des notifications" className="pt-2">
    <div className="px-2 pt-4 pb-2"><Skeleton className="h-3 w-20" /></div>
    {[56, 68, 48, 62, 52].map((w) => (
      <div key={w} className="flex gap-3 py-2.5 pr-3 pl-5">
        <Skeleton className="mt-0.5 size-7 shrink-0" />
        <div className="flex-1 pt-1">
          <div style={{ width: `${w}%` }}><Skeleton className="h-3.5" /></div>
          <div style={{ width: `${w + 20}%` }}><Skeleton className="mt-2 h-3" /></div>
        </div>
        <Skeleton className="mt-1 h-3 w-10 shrink-0" />
      </div>
    ))}
  </div>
);
