'use client';

import { CaretRightIcon } from '@phosphor-icons/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { Button } from '@/components/ui/controls';
import { ConfirmDialog } from '@/components/ui/overlay';
import { useDeletedQuestions, useForgetQuestion, useRestoreQuestion } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import type { QuestionSummary } from '@/lib/types';
import { Row } from './row';

/** At the end of the page, one line that opens on what was deleted. Nothing when there is none. */
export function DeletedQuestions() {
  const t = useT('ask');
  const { data: questions = [] } = useDeletedQuestions();
  const behavior = useReducedMotion() ? 'instant' : 'smooth';
  return (
    <AnimatePresence initial={false}>
      {questions.length > 0 && (
        <motion.details
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          // The line is often at the bottom of the window: what it opens would be out of sight.
          onToggle={(e) => e.currentTarget.open && e.currentTarget.scrollIntoView({ block: 'nearest', behavior })}
          className="group mt-6 scroll-mb-24"
        >
          <summary className="ml-4 inline-flex min-h-11 items-center gap-2 rounded-[9px] px-3 text-[16px] text-soft transition-colors duration-140 select-none hover:bg-hover hover:text-ink max-md:ml-0">
            {t('deleted', { count: questions.length })}
            <CaretRightIcon
              size={12}
              weight="bold"
              aria-hidden
              className="transition-transform duration-140 group-open:rotate-90"
            />
          </summary>
          <ul className="animate-rise pt-1">
            <AnimatePresence initial={false}>
              {questions.map((q) => (
                <Row key={q.id}>
                  <Deleted question={q} />
                </Row>
              ))}
            </AnimatePresence>
          </ul>
        </motion.details>
      )}
    </AnimatePresence>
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
    <div className="flex items-center gap-2 py-1 pr-4 pl-7 max-md:flex-wrap max-md:px-3">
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
