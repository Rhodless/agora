'use client';

import { Button } from '@/components/ui/controls';
import { Empty, Skeleton } from '@/components/ui/display';
import { Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useArchivedProblems, useMe, useRestoreProblem } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useDates, useT } from '@/lib/i18n';
import { Link, navigate } from '@/lib/router';
import type { ProblemSummary } from '@/lib/types';
import { titleOf } from './parts';
import { ProblemIcon } from './pickers';

/** The way back for archived problems: each one can be read, and restored by its author or an admin. */
export const ArchivedProblems = ({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) => (
  <Dialog open={open} onOpenChange={onOpenChange} title={useT('problems')('archived.title')}>
    <List />
  </Dialog>
);

const ROW = 'flex min-h-11 items-center gap-2.5 border-b border-line last:border-b-0';

/** Apart from the window: read only once it is open. */
function List() {
  const t = useT('problems');
  const retry = useT('common')('retry');
  const { data, error, isFetching, refetch } = useArchivedProblems();
  if (data?.length)
    return (
      <ul>
        {data.map((p) => (
          <ArchivedRow key={p.id} problem={p} />
        ))}
      </ul>
    );
  if (data) return <Empty title={t('archived.empty')} />;
  if (error)
    return (
      <Empty
        title={t('loadFailed')}
        action={
          <Button loading={isFetching} onClick={() => void refetch()}>
            {retry}
          </Button>
        }
      >
        {error.message}
      </Empty>
    );
  return (
    <div role="status" aria-label={t('loading')} className="animate-late">
      {['w-1/2', 'w-2/5', 'w-3/5'].map((w) => (
        <div key={w} className={ROW}>
          <Skeleton className="size-5" />
          <Skeleton className={cn('h-3.5', w)} />
          <Skeleton className="ml-auto h-7 w-16" />
        </div>
      ))}
    </div>
  );
}

function ArchivedRow({ problem: p }: { problem: ProblemSummary }) {
  const t = useT('problems');
  const shell = useT('shell');
  const dates = useDates();
  const { data: me } = useMe();
  const restore = useRestoreProblem();
  // mutateAsync: the row leaves the list before the answer is handled.
  const bringBack = () =>
    void restore.mutateAsync(p.id).then(
      () => toast.ok(shell('restored'), { label: t('open'), onClick: () => navigate(`/p/${p.id}`) }),
      () => {},
    );
  return (
    <li className={ROW}>
      <ProblemIcon icon={p.icon} />
      <Link
        href={`/p/${p.id}`}
        className={cn(
          'mr-auto min-w-0 truncate font-[550] decoration-line-strong underline-offset-[3px] hover:underline',
          !p.title && 'text-faint',
        )}
      >
        {titleOf(p)}
      </Link>
      {p.archivedAt && (
        <time
          dateTime={new Date(p.archivedAt).toISOString()}
          title={dates.full(p.archivedAt)}
          className="shrink-0 text-xs text-faint max-sm:hidden"
        >
          {dates.ago(p.archivedAt)}
        </time>
      )}
      {me?.role === 'admin' || me?.id === p.createdBy ? (
        <Button size="sm" loading={restore.isPending} onClick={bringBack}>
          {t('archived.restore')}
        </Button>
      ) : (
        <span className="shrink-0 text-xs text-soft">{shell('authorOnly')}</span>
      )}
    </li>
  );
}
