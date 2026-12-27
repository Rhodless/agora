'use client';

import { Page } from '@/components/page';
import type { Question } from '@/lib/types';

/** What the models answer, and what the person decides. No debate runs, and there may be no result at all. */
export function Answer({ question }: { question: Question }) {
  return (
    <Page title={question.title}>
      <h1>{question.decision ?? question.answer ?? question.title}</h1>
    </Page>
  );
}
