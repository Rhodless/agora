'use client';

import { AnimatePresence, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { Button } from '@/components/ui/controls';
import { Fold } from '@/components/ui/display';
import { ConfirmDialog } from '@/components/ui/overlay';
import { Row } from '@/components/ui/row';
import { useDeletedQuestions, useForgetQuestion, useRestoreQuestion } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import type { QuestionSummary } from '@/lib/types';

/** At the end of the page, one line that opens on what was deleted. Nothing when there is none. */
export function DeletedQuestions() {
  const t = useT('ask');
  const { data: questions = [] } = useDeletedQuestions();
  const behavior = useReducedMotion() ? 'instant' : 'smooth';
  if (!questions.length) return null;
  return (
    <section
      aria-label={t('deleted', { count: questions.length })}
      tabIndex={-1}
      className="mt-6 animate-fade px-7 max-md:px-3"
    >
      <Fold
        className="min-h-11 text-[16px] text-soft"
        title={t('deleted', { count: questions.length })}
        // The line is often at the bottom of the window: what it opens would be out of sight.
        onToggle={({ currentTarget: line }) => {
          if (line.open) setTimeout(() => line.scrollIntoView({ block: 'nearest', behavior }), 240);
        }}
      >
        <ul>
          <AnimatePresence initial={false}>
            {questions.map((q) => (
              <Row key={q.id}>
                <Deleted question={q} />
              </Row>
            ))}
          </AnimatePresence>
        </ul>
      </Fold>
    </section>
  );
}

/** It can be read, brought back, or erased for good. */
function Deleted({ question: q }: { question: QuestionSummary }) {
  const t = useT('ask');
  const common = useT('common');
  const [asking, setAsking] = useState(false);
  const restore = useRestoreQuestion();
  const forget = useForgetQuestion();
  return (
    <div className="flex items-center gap-2 py-1 max-md:flex-wrap">
      <Link
        href={`/q/${q.number}`}
        className="mr-auto line-clamp-2 min-w-0 py-2 wrap-anywhere hover:underline max-md:w-full"
      >
        {q.title}
      </Link>
      <Button variant="quiet" loading={restore.isPending} onClick={() => restore.mutate(q)} className="max-md:-ml-3">
        {common('restore')}
      </Button>
      <Button variant="quiet" onClick={() => setAsking(true)}>
        {t('erase')}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('eraseTitle')}
        text={t('eraseText', { title: q.title })}
        action={t('erase')}
        loading={forget.isPending}
        onConfirm={() => forget.mutate(q, { onSuccess: () => setAsking(false) })}
      />
    </div>
  );
}
