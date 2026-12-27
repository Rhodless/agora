'use client';

import { DotsThreeIcon, DownloadSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { Page } from '@/components/page';
import { IconButton } from '@/components/ui/controls';
import { Menu, MenuItem } from '@/components/ui/overlay';
import { exportUrl, useDecide, useDeleteQuestion, useUndecide } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { navigate } from '@/lib/router';
import { useKept } from '@/lib/storage';
import type { DecisionInput, Question } from '@/lib/types';
import { EndNotice, Others } from './again';
import { OwnWords } from './choices';
import { alone, shown } from './column';
import { Fold } from './fold';
import { Decided, Folded, NoResult, Open } from './views';

/**
 * What the models answer, then what the person decides. No debate runs, and there may be no result at all.
 * Once the decision is taken it comes first, and the rest folds under it.
 */
export function Answer({ question }: { question: Question }) {
  const t = useT('answer');
  const { debates, decision, decisionFrom, decidedAt } = question;
  const decide = useDecide(question);
  const undecide = useUndecide(question);
  const [words, setWords] = useKept(`decision:${question.number}`, '');
  const [reopened, setReopened] = useState<DecisionInput>();
  const goTo = useGoTo(decidedAt);

  const debate = shown(debates);
  const last = debates.at(-1);
  if (!debate || !last) return <Page title={question.title}>{null}</Page>;

  const locked = question.deletedAt !== null;
  const since = decidedAt ?? 0;
  // They may have debated again since the decision: their new answer is then open under it.
  const settled = decision !== null && !(debate.result && (debate.endedAt ?? 0) > since);
  const current = decision === null ? undefined : { text: decision, choice: decisionFrom ?? undefined };

  const choose = (input: DecisionInput) => {
    goTo('top');
    decide.mutate(input, { onSuccess: () => setWords('') });
  };
  const reopen = () => {
    goTo('choices');
    setReopened(current);
    undecide.mutate();
  };
  const ownWords = !locked && (
    <OwnWords
      label={debate.result ? t('own') : t('ownOnly')}
      text={words}
      onText={setWords}
      onDecide={() => choose({ text: words })}
    />
  );
  return (
    <Page title={question.title} actions={<More question={question} />}>
      <div className="mx-auto w-full max-w-[960px] px-6 pt-2 pb-28 max-md:px-5">
        {last !== debate && !last.result && !alone(last) && (last.endedAt ?? 0) > since && (
          <EndNotice question={question} debate={last} />
        )}
        <Asked question={question} />
        {decision !== null && (
          <Decided question={question} brief={!settled} reopen={locked || !settled ? undefined : reopen} />
        )}
        {settled ? (
          <Folded question={question} debate={debate} choose={locked ? undefined : choose} />
        ) : debate.result ? (
          <Open
            question={question}
            debate={debate}
            result={debate.result}
            ownWords={ownWords}
            before={current ?? reopened}
            choose={locked ? undefined : choose}
          />
        ) : (
          <NoResult question={question} debate={debate} ownWords={ownWords} />
        )}
        <Others question={question} debates={debates.filter((d) => d !== debate)} />
      </div>
    </Page>
  );
}

/** After a decision is taken or taken back, puts the page and the focus where the person looks next. */
function useGoTo(decidedAt: number | null) {
  const target = useRef<'top' | 'choices' | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page has changed once the decision has.
  useLayoutEffect(() => {
    const el = target.current && document.getElementById(target.current);
    target.current = null;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView();
  }, [decidedAt]);
  return (id: 'top' | 'choices') => void (target.current = id);
}

/** The question, and one click away, everything the person told them. */
function Asked({ question }: { question: Question }) {
  const t = useT('answer');
  const added = question.debates.filter((d) => d.text);
  if (!question.context && !added.length) return <p className="py-1.5 text-soft wrap-anywhere">{question.title}</p>;
  return (
    <Fold
      className="min-h-10 flex-wrap gap-x-3 text-soft"
      title={
        <>
          <span className="min-w-0 wrap-anywhere">{question.title}</span>
          <span className="-mr-1 text-ink underline decoration-line-strong underline-offset-4">{t('context')}</span>
        </>
      }
    >
      <div className="max-w-[820px] space-y-4 pt-2 pb-4">
        <Markdown text={question.context} />
        {added.map((d) => (
          <div key={d.id}>
            <p className="font-[550]">{t('youAdded')}</p>
            <Markdown text={d.text} />
          </div>
        ))}
      </div>
    </Fold>
  );
}

function More({ question }: { question: Question }) {
  const t = useT('answer');
  const remove = useDeleteQuestion();
  return (
    <Menu
      trigger={
        <IconButton label={t('more')}>
          <DotsThreeIcon size={22} weight="bold" />
        </IconButton>
      }
    >
      <MenuItem icon={<DownloadSimpleIcon size={18} />} href={exportUrl(question)}>
        {t('download')}
      </MenuItem>
      {question.deletedAt === null && (
        <MenuItem icon={<TrashIcon size={18} />} danger onSelect={() => (remove.mutate(question), navigate('/'))}>
          {t('delete')}
        </MenuItem>
      )}
    </Menu>
  );
}
