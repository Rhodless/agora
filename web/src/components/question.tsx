'use client';

import { isRefusal, useAgents, useAuthor, usePeople, useQuestion, useRestoreQuestion } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import type { QuestionSummary } from '@/lib/types';
import { Chat } from './chat/chat';
import { Page } from './page';
import { Failed, NotFound } from './states';
import { Button } from './ui/controls';
import { Skeleton } from './ui/display';

/** `/q/12`. */
export function QuestionPage({ number }: { number: number }) {
  const { data: question, error, refetch } = useQuestion(number);
  const agents = useAgents();
  const people = usePeople();
  // A question that was erased while it was open no longer exists either.
  if (isRefusal(error)) return <NotFound />;
  const failure = (!question && error) || (!agents.data && agents.error);
  if (failure)
    return (
      <Page>
        <Failed text={failure.message} retry={() => (void refetch(), void agents.refetch())} />
      </Page>
    );
  if (!question || !agents.data || people.isLoading) return <Loading />;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      {question.deletedAt !== null && <Deleted question={question} />}
      <Chat question={question} />
    </div>
  );
}

/** A deleted question can still be read. */
function Deleted({ question }: { question: QuestionSummary }) {
  const t = useT('common');
  const restore = useRestoreQuestion();
  const { who, name } = useAuthor()(question.deletedBy);
  return (
    <p className="flex items-center justify-center gap-3 bg-tag-yellow px-5 py-1 text-tag-yellow-ink">
      {t('questionIsDeleted', { who, name })}
      <Button loading={restore.isPending} onClick={() => restore.mutate(question)}>
        {t('restore')}
      </Button>
    </p>
  );
}

/** Messages, before anyone knows what they say. */
const Loading = () => (
  <Page>
    <div aria-busy className="animate-late mx-auto w-full max-w-[880px] space-y-7 px-4 pt-6">
      {[62, 88, 74].map((width) => (
        <div key={width} className="flex gap-2.5">
          <Skeleton className="size-9 shrink-0 rounded-md" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3.5 w-28" />
            <Skeleton className="h-3.5" />
            <span className="block" style={{ width: `${width}%` }}>
              <Skeleton className="h-3.5" />
            </span>
          </div>
        </div>
      ))}
    </div>
  </Page>
);
