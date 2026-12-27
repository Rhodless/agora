'use client';

import { Page } from '@/components/page';
import { button } from '@/components/ui/controls';
import { useQuestions } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';

/** `/`: ask a question, and find the past ones. */
export function Ask() {
  const t = useT('ask');
  const words = useT('common');
  const { data: questions = [] } = useQuestions();
  return (
    <Page
      actions={
        <Link href="/settings" className={button('quiet')}>
          {words('settings')}
        </Link>
      }
    >
      <h1>{t('title')}</h1>
      {questions.map((q) => (
        <Link key={q.id} href={`/q/${q.number}`}>
          {q.title}
        </Link>
      ))}
    </Page>
  );
}
