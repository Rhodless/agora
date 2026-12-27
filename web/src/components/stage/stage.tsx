'use client';

import { Page } from '@/components/page';
import { Button } from '@/components/ui/controls';
import { useStopDebate, useWho } from '@/lib/client/api';
import { headline, isRunning } from '@/lib/debate';
import { useT } from '@/lib/i18n';
import type { Debate, Question } from '@/lib/types';

/**
 * The debate, one voice at a time: live while it runs, or played again. `debate` changes with every word that is
 * written. `onLeave` shows the answer: call it once the debate is over.
 */
export function Stage({ question, debate, onLeave }: { question: Question; debate: Debate; onLeave: () => void }) {
  const t = useT('stage');
  const who = useWho();
  const stop = useStopDebate();
  return (
    <Page
      fixed
      title={question.title}
      heading={question.title}
      actions={
        isRunning(debate) ? (
          <Button variant="quiet" loading={stop.isPending} onClick={() => stop.mutate(debate)}>
            {t('stop')}
          </Button>
        ) : (
          <Button variant="primary" onClick={onLeave}>
            {t('read')}
          </Button>
        )
      }
    >
      {debate.turns.map((turn) => (
        <p key={turn.id}>
          {who(turn.agentId).name}: {headline(turn)}
        </p>
      ))}
    </Page>
  );
}
