'use client';

import { useState } from 'react';
import { isRefusal, useAgents, useQuestion, useRestoreQuestion } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { isRunning } from '@/lib/debate';
import { useT } from '@/lib/i18n';
import { navigate, useSearchParams } from '@/lib/router';
import type { QuestionSummary } from '@/lib/types';
import { Answer } from './answer/answer';
import { COLUMN, Page } from './page';
import { Stage } from './stage/stage';
import { Failed, NotFound } from './states';
import { Button } from './ui/controls';
import { Skeleton } from './ui/display';

/**
 * `/q/12`: the stage while a debate runs, and until the person leaves it; else the answer.
 * `/q/12?watch=1` plays the first debate again.
 */
export function QuestionPage({ number }: { number: number }) {
  const { data: question, error, refetch } = useQuestion(number);
  const agents = useAgents();
  const watch = Number(useSearchParams().get('watch'));
  const replayed = question?.debates[watch - 1];
  const last = question?.debates.at(-1);
  const [watched, setWatched] = useState<string>();
  // Whoever started it, a debate that begins takes the screen, and keeps it once it is over.
  if (last && isRunning(last) && last.id !== watched) setWatched(last.id);

  // A question that was erased while it was open no longer exists either.
  if (isRefusal(error)) return <NotFound />;
  const failure = (!question && error) || (!agents.data && agents.error);
  if (failure)
    return (
      <Page>
        <Failed text={failure.message} retry={() => (void refetch(), void agents.refetch())} />
      </Page>
    );
  if (!question || !agents.data) return <Loading />;

  const debate = replayed ?? question.debates.find((d) => d.id === watched);
  if (debate && question.deletedAt === null) {
    const leave = () => (setWatched(undefined), navigate(`/q/${number}`, { replace: true }));
    return <Stage key={debate.id} question={question} debate={debate} onLeave={leave} />;
  }
  return (
    <>
      {question.deletedAt !== null && <Deleted question={question} />}
      <Answer question={question} />
    </>
  );
}

/** A deleted question can still be read. */
function Deleted({ question }: { question: QuestionSummary }) {
  const t = useT('common');
  const restore = useRestoreQuestion();
  return (
    <p className="flex items-center justify-center gap-3 bg-wash px-5 py-1.5 text-soft">
      {t('questionIsDeleted')}
      <Button variant="quiet" loading={restore.isPending} onClick={() => restore.mutate(question)}>
        {t('restore')}
      </Button>
    </p>
  );
}

/** The question, the answer and its reasons, before anyone knows what they are. */
const Loading = () => (
  <Page>
    <div aria-busy className={cn(COLUMN, 'animate-late pt-4')}>
      <Skeleton className="w-72" />
      <Skeleton className="mt-6 h-9 w-[90%]" />
      <Skeleton className="mt-3 h-9 w-[55%]" />
      <Skeleton className="mt-8 w-[70%]" />
      <Skeleton className="mt-3 w-[62%]" />
    </div>
  </Page>
);
