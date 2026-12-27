'use client';

import { DotsThreeIcon, DownloadSimpleIcon, TrashIcon } from '@phosphor-icons/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { COLUMN, Page } from '@/components/page';
import { IconButton } from '@/components/ui/controls';
import { Fold } from '@/components/ui/display';
import { Menu, MenuItem } from '@/components/ui/overlay';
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
  const { debates, decision, decisionFrom, decidedAt } = question;
  const decide = useDecide(question);
  const undecide = useUndecide(question);
  const [words, setWords] = useKept(`decision:${question.number}`, '');
  const [reopened, setReopened] = useState<DecisionInput>();
  const goTo = useGoTo(decidedAt);

  const debate = shown(debates);
  const last = debates.at(-1);
  // The server was cut between the question and its debate.
  if (!debate || !last)
    return (
      <Page title={question.title} actions={<More question={question} />}>
        <div className={cn(COLUMN, 'pt-2 pb-28')}>
          <Asked question={question} />
          <Again question={question} title={t('againWith')} />
        </div>
      </Page>
    );

  const locked = question.deletedAt !== null;
  const since = decidedAt ?? 0;
  // They may have debated again since the decision: their new answer is then open under it.
  const settled = decision !== null && !(debate.result && (debate.endedAt ?? 0) > since);
  // Since then too, one model answered alone, or a debate ended without a result: it comes first.
  const newer = last !== debate && (last.endedAt ?? 0) > since ? last : undefined;
  const others = debates.filter((d) => d !== debate && (d !== newer || !alone(d)));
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
      <div className={cn(COLUMN, 'pt-2 pb-28')}>
        {newer &&
          (alone(newer) ? (
            <div className="mb-5 rounded-[9px] bg-wash px-4">
              <Other question={question} debate={newer} open />
            </div>
          ) : (
            <EndNotice question={question} debate={newer} />
          ))}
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
      <MenuItem icon={<DownloadSimpleIcon size={18} weight="fill" />} href={exportUrl(question)}>
        {t('download')}
      </MenuItem>
      {question.deletedAt === null && (
        <MenuItem
          icon={<TrashIcon size={18} weight="fill" />}
          danger
          onSelect={() => (remove.mutate(question), navigate('/'))}
        >
          {t('delete')}
        </MenuItem>
      )}
    </Menu>
  );
}
