'use client';

import { Page } from '@/components/page';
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
  const words = useT('common');
  const reads = [useQuestions(), useAgents(), useProviders()] as const;
  const failure = reads.find((r) => !r.data && r.error)?.error;
  const [{ data: questions }] = reads;
  const first = questions?.length === 0;
  return (
    <Page
      actions={
        <Link href="/settings" className={button('quiet')}>
          {words('settings')}
        </Link>
      }
    >
      {failure ? (
        <Failed text={failure.message} retry={() => reads.forEach((r) => void r.refetch())} />
      ) : (
        <div
          className={cn(
            'mx-auto w-full max-w-[868px] animate-fade px-6 pb-24 max-md:px-4',
            first ? 'pt-[clamp(16px,13vh,140px)]' : 'pt-[clamp(8px,6vh,64px)]',
          )}
        >
          <h1 className="px-7 text-[34px] leading-[1.2] font-semibold tracking-[-0.022em] text-balance max-md:px-3 max-md:text-[27px]">
            {t('title')}
          </h1>
          {first && <p className="mt-2.5 max-w-[640px] px-7 text-pretty text-soft max-md:px-3">{t('how')}</p>}
          <QuestionBox first={first} />
          {!first && <PastQuestions questions={questions} />}
          <DeletedQuestions />
        </div>
      )}
    </Page>
  );
}
