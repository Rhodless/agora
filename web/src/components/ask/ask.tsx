'use client';

import { COLUMN, Page } from '@/components/page';
import { Failed } from '@/components/states';
import { useAgents, useProviders, useQuestions } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { QuestionBox } from './question-box';
import { QuestionTable } from './question-table';

/** `/`: ask a question, and see where the past ones ended up. */
export function Ask() {
  const t = useT('ask');
  const reads = [useQuestions(), useAgents(), useProviders()] as const;
  const failure = reads.find((r) => !r.data && r.error)?.error;
  const [{ data: questions }] = reads;
  const first = questions?.length === 0;
  return (
    <Page heading={<p className="font-[500]">{t('new')}</p>}>
      {failure ? (
        <Failed text={failure.message} retry={() => reads.forEach((r) => void r.refetch())} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className={cn(COLUMN, 'animate-fade pt-14 pb-20 max-md:pt-6')}>
            <h1 className="title text-balance">{t('title')}</h1>
            <p className="mt-1.5 text-pretty text-soft">{t('how')}</p>
            <QuestionBox first={first} />
            {!first && <QuestionTable questions={questions} />}
          </div>
        </div>
      )}
    </Page>
  );
}
