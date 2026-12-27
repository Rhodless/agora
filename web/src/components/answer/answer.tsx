'use client';

import { DownloadSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { COLUMN, Page } from '@/components/page';
import { button, IconButton } from '@/components/ui/controls';
import { Fold } from '@/components/ui/display';
import { toast } from '@/components/ui/toast';
import { exportUrl, useDecide, useDeleteQuestion, useUndecide } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { navigate } from '@/lib/router';
import { useKept } from '@/lib/storage';
import type { DecisionInput, Question } from '@/lib/types';
import { EndNotice, Other } from './again';
import { OwnWords } from './choices';
import { alone, shown } from './column';
import { Again, Decided, Folded, NoResult, Open } from './views';

/**
 * What the models answer, then what the person decides. No debate runs, and there may be no result at all.
 * Once the decision is taken it comes first, and the rest folds under it.
 */
export function Answer({ question }: { question: Question }) {
  const t = useT('answer');
  const common = useT('common');
  const { debates, decision, decisionFrom, decidedAt } = question;
  const decide = useDecide(question);
  const undecide = useUndecide(question);
  const [words, setWords] = useKept(`decision:${question.number}`, '');
  /** The decision that the person is changing, by its date. It holds until another one is taken. */
  const [changing, setChanging] = useState<number | null>(null);

  // The page and the focus go where the person looks next, once the page has changed.
  const next = useRef<'top' | 'choices' | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: these two change the page.
  useLayoutEffect(() => {
    const el = next.current && document.getElementById(next.current);
    next.current = null;
    if (el) el.focus({ preventScroll: true }), el.scrollIntoView();
  }, [decidedAt, changing]);

  const debate = shown(debates);
  const last = debates.at(-1);
  // The server was cut between the question and its debate.
  if (!debate || !last)
    return (
      <Page title={question.title} actions={<Actions question={question} />}>
        <div className={cn(COLUMN, 'pt-2 pb-28')}>
          <Asked question={question} />
          <Again question={question} title={t('againWith')} />
        </div>
      </Page>
    );

  const locked = question.deletedAt !== null;
  const since = decidedAt ?? 0;
  // They may have debated again since the decision: their new answer is then open under it.
  const renewed = decision !== null && debate.result !== null && (debate.endedAt ?? 0) > since;
  const settled = decision !== null && !renewed && changing !== decidedAt;
  // Since then too, one model answered alone, or a debate ended without a result: it comes first.
  const newer = last !== debate && (last.endedAt ?? 0) > since ? last : undefined;
  const others = debates.filter((d) => d !== debate && (d !== newer || !alone(d)));
  const current = decision === null ? undefined : { text: decision, choice: decisionFrom ?? undefined };

  const choose = (input: DecisionInput) => {
    next.current = 'top';
    const undo = () => {
      if (!input.choice) setWords(input.text);
      if (current) decide.mutate(current);
      else undecide.mutate();
    };
    decide.mutate(input, {
      onSuccess: () => {
        if (input.text === words) setWords('');
        toast(t('decided'), { label: common('undo'), onClick: undo });
      },
    });
  };
  const change = () => {
    next.current = 'choices';
    if (decision && !decisionFrom && !words) setWords(decision);
    setChanging(decidedAt);
  };
  const keep = () => {
    if (renewed && current) return choose(current);
    next.current = 'top';
    setChanging(null);
  };
  const choices = {
    question,
    debate,
    renewed,
    choose: locked ? undefined : choose,
    keep: locked || !current ? undefined : keep,
    ownWords: !locked && (
      <OwnWords
        label={debate.result ? t('own') : t('ownOnly')}
        text={words}
        onText={setWords}
        onDecide={() => choose({ text: words })}
      />
    ),
  };
  return (
    <Page title={question.title} actions={<Actions question={question} />}>
      <div className={cn(COLUMN, 'pt-2 pb-28')}>
        {newer &&
          (alone(newer) ? (
            <div className="mb-5 rounded-[9px] bg-wash px-4">
              <Other question={question} debate={newer} open />
            </div>
          ) : (
            <EndNotice question={question} debate={newer} />
          ))}
        <Asked question={question} added={settled ? undefined : debate.text} />
        {decision !== null && (
          <Decided question={question} brief={!settled} onChange={locked || !settled ? undefined : change} />
        )}
        {settled ? (
          <Folded question={question} debate={debate} choose={choices.choose} />
        ) : debate.result ? (
          <Open {...choices} result={debate.result} />
        ) : (
          <NoResult {...choices} />
        )}
        {others.length > 0 && (
          <section className="mt-12">
            <h2 className="heading">{t('others', { count: others.length })}</h2>
            <div className="mt-3 divide-y divide-line border-y border-line">
              {others.map((d) => (
                <Other key={d.id} question={question} debate={d} />
              ))}
            </div>
          </section>
        )}
      </div>
    </Page>
  );
}

/** The question, and one click away, everything the person told them. `added`: what this answer has taken into account. */
function Asked({ question, added }: { question: Question; added?: string }) {
  const t = useT('answer');
  // What one model was asked alone is listed with its answer: the others have not read it.
  const told = question.debates.filter((d) => d.text && d.agentIds.length > 1);
  return (
    <div className="text-soft wrap-anywhere">
      {question.context || told.length ? (
        <Fold
          className="min-h-10 flex-wrap gap-x-3"
          title={
            <>
              <span className="min-w-0">{question.title}</span>
              <span className="-mr-1 text-ink underline decoration-line-strong underline-offset-4">{t('context')}</span>
            </>
          }
        >
          <div className="max-w-[820px] space-y-4 pt-2 pb-4">
            <Markdown text={question.context} />
            {told.map((d) => (
              <div key={d.id}>
                <p className="font-[550]">{t('youAdded')}</p>
                <Markdown text={d.text} />
              </div>
            ))}
          </div>
        </Fold>
      ) : (
        <p className="py-1.5">{question.title}</p>
      )}
      {added && (
        <p className="line-clamp-2">
          {t('youAdded')} {added}
        </p>
      )}
    </div>
  );
}

function Actions({ question }: { question: Question }) {
  const t = useT('answer');
  const remove = useDeleteQuestion();
  return (
    <>
      <a
        href={exportUrl(question)}
        download
        title={t('download')}
        aria-label={t('download')}
        className={button('quiet')}
      >
        <DownloadSimpleIcon size={20} weight="fill" />
      </a>
      {question.deletedAt === null && (
        <IconButton label={t('delete')} onClick={() => (remove.mutate(question), navigate('/'))}>
          <TrashIcon size={20} weight="fill" />
        </IconButton>
      )}
    </>
  );
}
