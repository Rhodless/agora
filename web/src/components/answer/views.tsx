'use client';

import type { ReactNode } from 'react';
import { Markdown } from '@/components/markdown';
import { Button } from '@/components/ui/controls';
import { Fold, ONE_LINE } from '@/components/ui/display';
import { useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { headline } from '@/lib/debate';
import { useDates, useT } from '@/lib/i18n';
import type { Debate, DebateResult, DecisionInput, Question } from '@/lib/types';
import { Ended, GoAgain } from './again';
import { Options } from './choices';
import { alone } from './column';
import { Agreement, Checks, Disagreements, GaveUp, Headline, Support } from './result';
import { Whole } from './whole';

interface Choices {
  question: Question;
  debate: Debate;
  /** They have debated again since the decision. */
  renewed: boolean;
  /** Left out: they can only be read. */
  choose?: (decision: DecisionInput) => void;
  /** Keeps the decision that is already taken. */
  keep?: () => void;
  ownWords: ReactNode;
}

/** Their answer, what each of them gave up, and what the person can choose. */
export function Open({
  question,
  debate,
  result,
  renewed,
  choose,
  keep,
  ownWords,
}: Choices & { result: DebateResult }) {
  const t = useT('answer');
  const common = useT('common');
  return (
    <>
      <Headline lead={renewed ? t('newAnswer') : common('theirAnswer')} second={question.decision !== null}>
        {result.answer}
      </Headline>
      <Agreement result={result} />
      {/* On a phone the choice comes first: what they gave up would push it off the screen. */}
      <div className="flex flex-col max-md:flex-col-reverse">
        <GaveUp debate={debate} />
        <section className="mt-8">
          <Choose title={t('choose')} keep={keep} />
          <Options question={question} debate={debate} result={result} choose={choose} />
          <div className="border-t border-line pt-5">{ownWords}</div>
        </section>
      </div>
      <Checks checks={result.check} />
      <Lines>
        <Rest question={question} debate={debate} />
      </Lines>
      <Again question={question} title={t('again')} />
    </>
  );
}

/** One model alone has answered, or the debate ended before its result. */
export function NoResult({ question, debate, keep, ownWords }: Choices) {
  const t = useT('answer');
  const who = useWho();
  const answer = alone(debate);
  return (
    <>
      {answer ? (
        <>
          <Headline lead={t('answerOf', { name: who(answer.agentId).name })} second={question.decision !== null}>
            {headline(answer)}
          </Headline>
          <Markdown text={answer.text} className="mt-4 max-w-[820px]" />
        </>
      ) : (
        <Ended question={question} debate={debate} />
      )}
      {debate.turns.some((x) => x.text) && (
        <section className="mt-10">
          <Choose title={t('decideAlone')} keep={keep} />
          {ownWords}
        </section>
      )}
      <Again question={question} title={answer ? t('again') : t('againWith')} />
    </>
  );
}

/** What the person decided, from an option or in their own words. `brief`: there is something to choose under it. */
export function Decided({ question, brief, onChange }: { question: Question; brief: boolean; onChange?: () => void }) {
  const t = useT('answer');
  const lead = useT('common')('youDecided');
  const { date } = useDates();
  const from = question.decisionFrom;
  const options = brief ? [] : (question.debates.find((d) => d.id === from?.debateId)?.result?.options ?? []);
  const option = options[from?.option ?? 0];
  return (
    <>
      <Headline lead={lead}>{question.decision ?? ''}</Headline>
      {option && <Markdown text={option.detail} className="mt-4 max-w-[820px]" />}
      <p className={cn('mt-4 text-soft wrap-anywhere', brief && 'mb-12')}>
        {option && <Support options={options} option={option} />}{' '}
        {question.decidedAt && t('decidedOn', { date: date(question.decidedAt) })}
      </p>
      {onChange && (
        <Button className="mt-5" onClick={onChange}>
          {t('change')}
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
  const others = (result?.options.length ?? 0) - (question.decisionFrom?.debateId === debate.id ? 1 : 0);
  return (
    <>
      {result && <Checks checks={result.check} />}
      <Lines>
        {result && (
          <Line title={`${common('theirAnswer')} ${result.answer}`} cut>
            <div className="pb-8">
              <Agreement result={result} />
              <GaveUp debate={debate} />
            </div>
          </Line>
        )}
        {answer && (
          <Line title={`${t('answerOf', { name: who(answer.agentId).name })} ${headline(answer)}`} cut>
            <Markdown text={answer.text} className="max-w-[820px] pb-8" />
          </Line>
        )}
        {result && others > 0 && (
          <Line title={t('notChosen', { count: others })}>
            <Options question={question} debate={debate} result={result} choose={choose} onlyOthers />
          </Line>
        )}
        <Rest question={question} debate={debate} />
        <Line title={t('changed')}>
          <div className="pt-1 pb-8">
            <GoAgain question={question} />
          </div>
        </Line>
      </Lines>
    </>
  );
}

export const Again = ({ question, title }: { question: Question; title: string }) =>
  question.deletedAt === null && (
    <section className="mt-12">
      <h2 className="heading mb-3">{title}</h2>
      <GoAgain question={question} />
    </section>
  );

/** What the person is asked. "Change my decision" comes here. */
function Choose({ title, keep }: { title: string; keep?: () => void }) {
  const t = useT('answer');
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <h2 id="choices" tabIndex={-1} className="scroll-mt-5 text-[26px] font-semibold">
        {title}
      </h2>
      {keep && <Button onClick={keep}>{t('keepDecision')}</Button>}
    </div>
  );
}

const Lines = ({ children }: { children: ReactNode }) => (
  <div className="mt-10 divide-y divide-line border-y border-line">{children}</div>
);

/** `cut`: the title is what a model wrote, and holds on one line until it is open. */
const Line = ({ title, cut, children }: { title: string; cut?: boolean; children: ReactNode }) => (
  <Fold className="w-full py-4 font-[550]" title={<span className={cut ? ONE_LINE : 'min-w-0'}>{title}</span>}>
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
