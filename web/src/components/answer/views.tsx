'use client';

import type { ReactNode } from 'react';
import { Markdown } from '@/components/markdown';
import { Button } from '@/components/ui/controls';
import { useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { headline } from '@/lib/debate';
import { useDates, useT } from '@/lib/i18n';
import type { Debate, DebateResult, DecisionInput, Question } from '@/lib/types';
import { Ended, GoAgain } from './again';
import { Options } from './choices';
import { alone } from './column';
import { Fold, ONE_LINE } from './fold';
import { Agreement, Checks, Disagreements, GaveUp, Marks, useNames } from './result';
import { Whole } from './whole';

/**
 * The page in one sentence: their answer, or the decision, in the same place and the same type.
 * `second`: it comes under the decision.
 */
function Headline({ lead, second, children }: { lead: string; second?: boolean; children: string }) {
  const Tag = second ? 'h2' : 'h1';
  return (
    <Tag
      id={second ? undefined : 'top'}
      tabIndex={-1}
      className="mt-2 scroll-mt-60 animate-rise text-[34px] leading-[1.2] font-[650] tracking-[-0.02em] text-pretty wrap-anywhere outline-none max-md:mt-3 max-md:text-[27px]"
    >
      <span className="text-soft">{lead}</span> {children}
    </Tag>
  );
}

/** Their answer, what each of them gave up, and what the person can choose. `before`: a decision they can keep. */
export function Open({
  question,
  debate,
  result,
  ownWords,
  before,
  choose,
}: {
  question: Question;
  debate: Debate;
  result: DebateResult;
  ownWords: ReactNode;
  before?: DecisionInput;
  choose?: (decision: DecisionInput) => void;
}) {
  const t = useT('answer');
  const common = useT('common');
  const again = question.decision !== null;
  return (
    <>
      <Headline lead={again ? t('newAnswer') : common('theirAnswer')} second={again}>
        {result.answer}
      </Headline>
      <Agreement debate={debate} result={result} />
      <GaveUp debate={debate} />
      <section className="mt-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <Choose>{t('choose')}</Choose>
          {before && choose && <Button onClick={() => choose(before)}>{t('keepDecision')}</Button>}
        </div>
        <Options debate={debate} result={result} choose={choose} />
        <div className="border-t border-line pt-5">{ownWords}</div>
      </section>
      <Checks checks={result.check} />
      <Lines>
        <Rest question={question} debate={debate} />
      </Lines>
      <Again question={question} title={t('again')} />
    </>
  );
}

/** One model alone has answered, or the debate ended before its result. */
export function NoResult({ question, debate, ownWords }: { question: Question; debate: Debate; ownWords: ReactNode }) {
  const t = useT('answer');
  const who = useWho();
  const answer = alone(debate);
  return (
    <>
      {answer ? (
        <>
          <Headline lead={t('answerOf', { name: who(answer.agentId).name })}>{headline(answer)}</Headline>
          <Markdown text={answer.text} className="mt-4 max-w-[820px]" />
        </>
      ) : (
        <Ended question={question} debate={debate} />
      )}
      {debate.turns.some((x) => x.text) && (
        <section className="mt-10 space-y-3">
          <Choose>{t('decideAlone')}</Choose>
          {ownWords}
        </section>
      )}
      <Again question={question} title={answer ? t('again') : t('againWith')} />
    </>
  );
}

/** What the person decided, from an option or in their own words. `brief`: they have debated again since. */
export function Decided({ question, brief, reopen }: { question: Question; brief: boolean; reopen?: () => void }) {
  const t = useT('answer');
  const lead = useT('common')('youDecided');
  const { date } = useDates();
  const names = useNames();
  const from = question.decisionFrom;
  const debate = brief ? undefined : question.debates.find((d) => d.id === from?.debateId);
  const option = debate?.result?.options[from?.option ?? 0];
  const stands = (['for', 'unsure', 'against'] as const).flatMap((stand) => {
    const ids = option?.stands.filter((s) => s.stand === stand).map((s) => s.agentId) ?? [];
    return ids.length ? t(`supporters.${stand}`, { names: names(ids), count: ids.length }) : [];
  });
  return (
    <>
      <Headline lead={lead}>{question.decision ?? ''}</Headline>
      {option && <Markdown text={option.detail} className="mt-4 max-w-[820px]" />}
      <p className={cn('mt-4 text-soft', brief && 'mb-12')}>
        {option && <Marks ids={option.stands.map((s) => s.agentId)} />}
        {[...stands, question.decidedAt && t('decidedOn', { date: date(question.decidedAt) })]
          .filter(Boolean)
          .join(' ')}
      </p>
      {reopen && (
        <Button className="mt-5" onClick={reopen}>
          {t('reopen')}
        </Button>
      )}
    </>
  );
}

/** Under a decision: what to do before acting, then everything else on one line each. */
export function Folded({
  question,
  debate,
  choose,
}: {
  question: Question;
  debate: Debate;
  choose?: (decision: DecisionInput) => void;
}) {
  const t = useT('answer');
  const common = useT('common');
  const who = useWho();
  const { result } = debate;
  const answer = alone(debate);
  const chosen = question.decisionFrom?.debateId === debate.id ? question.decisionFrom.option : null;
  const others = (result?.options.length ?? 0) - (chosen === null ? 0 : 1);
  return (
    <>
      {result && <Checks checks={result.check} />}
      <Lines>
        {result && (
          <Line title={`${common('theirAnswer')} ${result.answer}`}>
            <div className="pb-8">
              <Agreement debate={debate} result={result} />
              <GaveUp debate={debate} />
            </div>
          </Line>
        )}
        {answer && (
          <Line title={`${t('answerOf', { name: who(answer.agentId).name })} ${headline(answer)}`}>
            <Markdown text={answer.text} className="max-w-[820px] pb-8" />
          </Line>
        )}
        {result && others > 0 && (
          <Line title={t('notChosen', { count: others })}>
            <Options debate={debate} result={result} choose={choose} except={chosen} />
          </Line>
        )}
        <Rest question={question} debate={debate} />
        <Line title={t('again')}>
          <div className="pt-1 pb-8">
            <GoAgain question={question} />
          </div>
        </Line>
      </Lines>
    </>
  );
}

const Again = ({ question, title }: { question: Question; title: string }) =>
  question.deletedAt === null && (
    <section className="mt-12">
      <h2 className="mb-3 text-[20px] font-semibold">{title}</h2>
      <GoAgain question={question} />
    </section>
  );

/** What the person is asked. "Open again" comes here. */
const Choose = ({ children }: { children: string }) => (
  <h2 id="choices" tabIndex={-1} className="scroll-mt-5 text-[26px] font-[650] outline-none">
    {children}
  </h2>
);

const Lines = ({ children }: { children: ReactNode }) => (
  <div className="mt-10 divide-y divide-line border-y border-line">{children}</div>
);

const Line = ({ title, children }: { title: string; children: ReactNode }) => (
  <Fold className="w-full py-4 font-[550]" title={<span className={ONE_LINE}>{title}</span>}>
    {children}
  </Fold>
);

function Rest({ question, debate }: { question: Question; debate: Debate }) {
  const t = useT('answer');
  const count = debate.result?.disagreements.length ?? 0;
  return (
    <>
      {debate.result && count > 0 && (
        <Line title={t('disagree', { count })}>
          <Disagreements disagreements={debate.result.disagreements} />
        </Line>
      )}
      {!alone(debate) && (
        <Line title={t('whole')}>
          <Whole question={question} debate={debate} />
        </Line>
      )}
    </>
  );
}
