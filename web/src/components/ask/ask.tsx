'use client';

import { COLUMN, Page } from '@/components/page';
import { Failed } from '@/components/states';
import { button } from '@/components/ui/controls';
import { useAgents, useProviders, useQuestions } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { DeletedQuestions } from './deleted-questions';
import { PastQuestions } from './past-questions';
import { QuestionBox } from './question-box';

/** `/`: ask a question, and find the past ones. */
export function Ask() {
  const t = useT('ask');
  const common = useT('common');
  const reads = [useQuestions(), useAgents(), useProviders()] as const;
  const failure = reads.find((r) => !r.data && r.error)?.error;
  const [{ data: questions }] = reads;
  const first = questions?.length === 0;
  return (
    <Page
      actions={
        <Link href="/settings" className={button('quiet')}>
          {common('settings')}
        </Link>
      }
    >
      {failure ? (
        <Failed text={failure.message} retry={() => reads.forEach((r) => void r.refetch())} />
      ) : (
        <div
          // On a phone, the box is wider than the text of the other screens, and its own text starts at the same place.
          className={cn(COLUMN, 'max-w-[868px] animate-fade pt-[clamp(8px,6vh,64px)] pb-28 max-md:px-2')}
        >
          <h1 className="title px-7 text-balance max-md:px-3">{t('title')}</h1>
          {first && <p className="mt-2.5 max-w-[640px] px-7 text-pretty text-soft max-md:px-3">{t('how')}</p>}
          <QuestionBox first={first} />
          {!first && <PastQuestions questions={questions} />}
          <DeletedQuestions />
        </div>
      )}
    </Page>
  );
}
