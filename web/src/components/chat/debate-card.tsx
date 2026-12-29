'use client';

import { CaretRightIcon, CheckCircleIcon, CheckIcon } from '@phosphor-icons/react';
import { type ComponentProps, type FormEvent, type KeyboardEvent, type ReactNode, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { Button, button, HIT, Textarea } from '@/components/ui/controls';
import { Avatar, Pill } from '@/components/ui/display';
import { Popover, Tip } from '@/components/ui/overlay';
import { useAgents, useAuthor, useDecide, useGoAgain, useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { AGREEMENT_COLOR, STAND_COLOR, TAG_CLASS } from '@/lib/colors';
import { isRunning } from '@/lib/debate';
import { noteText, useT } from '@/lib/i18n';
import type { Author } from '@/lib/people';
import { Link } from '@/lib/router';
import { useKept } from '@/lib/storage';
import {
  type Debate,
  type DebateResult,
  type DecisionInput,
  MAX_TEXT,
  type Opt,
  type Question,
  type StandOf,
} from '@/lib/types';
import { Avatars, Dots, Elapsed, Notice, useSmoothHeight } from './bits';

/**
 * The debate seen from the conversation: its progress while it lasts, then their answer and what the person can choose.
 * What the models said to each other is beside it.
 */
export function DebateCard({
  question,
  debate: d,
  last,
  opened,
  onOpen,
}: {
  question: Question;
  debate: Debate;
  /** It can be started again, or decided without a result. */
  last: boolean;
  opened: boolean;
  onOpen: () => void;
}) {
  const t = useT('chat');
  const author = useAuthor();
  const box = useSmoothHeight<HTMLDivElement>(d.status);
  const live = isRunning(d);
  const locked = question.deletedAt !== null;
  const { mutate: choose } = useDecide(question);
  const exchanges = !opened && (
    <Button size="sm" onClick={onOpen}>
      {live ? t('followDebate') : t('readExchanges', { count: d.turns.length })}
    </Button>
  );
  return (
    <div
      ref={box}
      className="mt-1 mb-1 max-w-[720px] rounded-lg bg-paper shadow-[inset_0_0_0_1px_var(--color-line-strong)]"
    >
      <div key={live ? 'live' : d.status} className="animate-fade p-4 @max-[360px]:p-3">
        {live ? (
          <>
            <Progress d={d} />
            <LeftOut d={d} />
            {exchanges && <div className="mt-3">{exchanges}</div>}
          </>
        ) : d.result ? (
          <>
            <Result
              question={question}
              d={d}
              result={d.result}
              choose={locked ? undefined : (decision) => choose(decision)}
            />
            <LeftOut d={d} />
            {exchanges && <div className="mt-4">{exchanges}</div>}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
              <Avatars ids={d.agentIds} />
              <span className="font-semibold">{d.status === 'stopped' ? t('debateStopped') : t('debateFailed')}</span>
            </div>
            <Notice tone={d.status === 'stopped' ? 'quiet' : 'error'}>
              {d.error
                ? noteText(d.error)
                : d.stoppedBy
                  ? t('stoppedBy', { name: author(d.stoppedBy).name, round: d.round, rounds: d.rounds })
                  : t('stoppedAt', { round: d.round, rounds: d.rounds })}
            </Notice>
            <LeftOut d={d} />
            <div className="mt-3 flex flex-wrap gap-2">
              {exchanges}
              {last && !locked && <RunAgain question={question} debate={d} />}
            </div>
            {last && !locked && d.turns.some((x) => x.text) && (
              <OwnWords question={question} title={t('decideAlone')} onDecide={(decision) => choose(decision)} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function RunAgain({ question, debate }: { question: Question; debate: Debate }) {
  const t = useT('chat');
  const again = useGoAgain(question);
  const { data: agents = [] } = useAgents();
  // The same models, but for those that were removed since.
  const same = agents.filter((a) => debate.agentIds.includes(a.id) && !a.deleted);
  if (debate.error?.code === 'debate_silent' && !same.some((a) => a.available))
    return (
      <Link href="/settings" className={button('secondary', undefined, 'sm')}>
        {t('seeSettings')}
      </Link>
    );
  return (
    <Button
      size="sm"
      loading={again.isPending}
      onClick={() => again.mutate({ text: debate.text, ...(same.length && { agentIds: same.map((a) => a.id) }) })}
    >
      {t('runAgain')}
    </Button>
  );
}

/** Models that could not come, and why. */
function LeftOut({ d }: { d: Debate }) {
  const t = useT('chat');
  const who = useWho();
  if (!d.skipped.length) return null;
  return (
    <div className="mt-3 space-y-1 text-[13px] text-soft">
      {d.skipped.map((s) => (
        <p key={s.agentId}>{t('leftOut', { name: who(s.agentId).name, reason: noteText(s.reason) })}</p>
      ))}
    </div>
  );
}

/* ---------- While it lasts ---------- */

function Progress({ d }: { d: Debate }) {
  const t = useT('chat');
  const who = useWho();
  const synthesis = d.status === 'concluding';
  const agents = d.agentIds.map((id) => {
    const said = d.turns.filter((x) => x.agentId === id);
    const now = said.find((x) => x.round === d.round);
    const { name } = who(id);
    const busy = now?.status === 'pending' || now?.status === 'writing';
    const phrase = !now
      ? t(said.at(-1)?.status === 'error' ? 'agent.silent' : 'agent.waiting', { name })
      : now.status === 'error'
        ? t('agent.silent', { name })
        : now.status === 'done'
          ? t('agent.answered', { name })
          : now.against
            ? t('agent.answering', { name, other: who(now.against.agentId).name })
            : now.claim || now.text
              ? t('agent.writing', { name })
              : t(d.round > 1 ? 'agent.reading' : 'agent.thinking', { name });
    // A model that fails leaves the debate: it does not come back in the next rounds.
    return { id, busy, phrase, ok: now?.status === 'done', over: !busy && (!!now || said.at(-1)?.status === 'error') };
  });
  const share = agents.filter((a) => a.over).length / Math.max(1, agents.length);
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <Avatars ids={d.agentIds} />
        <p role="status" className="min-w-0 flex-1 leading-5 font-semibold">
          {synthesis ? (
            <>
              {t('concluding')}
              <Dots />
            </>
          ) : (
            t('round.progress', { round: d.round, rounds: d.rounds })
          )}
        </p>
        <Elapsed from={d.createdAt} className="ml-auto" />
      </div>
      <div aria-hidden className="mt-3 flex gap-1">
        {Array.from({ length: d.rounds }, (_, i) => (
          <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-active">
            <span
              className="block h-full origin-left rounded-full bg-blue transition-transform duration-[280ms] ease-out"
              style={{
                transform: `scaleX(${synthesis || i < d.round - 1 ? 1 : i === d.round - 1 ? Math.max(0.06, share) : 0})`,
              }}
            />
          </span>
        ))}
      </div>
      {!synthesis && (
        <ul className="mt-3 grid gap-1.5 text-sm @min-[520px]:grid-cols-2">
          {agents.map((a) => (
            <li key={a.id} className="flex h-5 min-w-0 items-center gap-2">
              <span className="flex w-4 shrink-0 justify-center">
                {a.ok ? (
                  <CheckIcon size={14} weight="bold" className="text-green" />
                ) : (
                  <span className={cn('size-1.5 rounded-full', a.busy ? 'animate-pulse bg-blue' : 'bg-line-strong')} />
                )}
              </span>
              <span className={cn('truncate', a.busy ? 'text-ink' : 'text-soft')}>{a.phrase}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ---------- Their answer ---------- */

function Result({
  question,
  d,
  result,
  choose,
}: {
  question: Question;
  d: Debate;
  result: DebateResult;
  /** Left out: it can only be read. */
  choose?: (decision: DecisionInput) => void;
}) {
  const t = useT('chat');
  const author = useAuthor()(question.decidedBy);
  const { decisionFrom } = question;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
        <Pill dot color={AGREEMENT_COLOR[result.agreement]} className="mr-auto">
          {t(`agreement.${result.agreement}`)}
        </Pill>
        <Avatars ids={d.agentIds} />
      </div>
      <h3 className="mt-2.5 text-[17px] leading-snug font-semibold tracking-[-0.01em] text-pretty wrap-anywhere">
        {result.answer}
      </h3>
      <Markdown text={result.why} className="mt-1.5 leading-[23px]" />

      <section className="mt-4">
        <h4 className="text-[13px] font-semibold text-soft">{t('choose')}</h4>
        <ul className="mt-2 divide-y divide-line border-y border-line">
          {result.options.map((option, i) => (
            <Option
              key={option.title}
              option={option}
              chosen={decisionFrom?.debateId === d.id && decisionFrom.option === i ? author : undefined}
              onChoose={choose && (() => choose({ text: '', choice: { debateId: d.id, option: i } }))}
            />
          ))}
        </ul>
        {choose && <OwnWords question={question} title={t('own')} onDecide={choose} />}
      </section>

      <div className="mt-3 space-y-0.5">
        {result.check.length > 0 && (
          <More title={t('before', { count: result.check.length })}>
            <ul>
              {result.check.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </More>
        )}
        <GaveUp d={d} />
        <Disagreements result={result} />
      </div>
    </>
  );
}

/** What one can do: what it is, who is for it, and the button that decides, or who `chose` it. */
function Option({ option, chosen, onChoose }: { option: Opt; chosen?: Author; onChoose?: () => void }) {
  const t = useT('chat');
  return (
    <li className="py-3.5">
      <p className="font-semibold wrap-anywhere">{option.title}</p>
      <Markdown text={option.detail} className="mt-0.5 text-sm text-soft" />
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-72 flex-wrap gap-1.5">
          {option.stands.map((s) => (
            <Position key={s.agentId} stand={s} />
          ))}
        </div>
        {chosen ? (
          <span className="inline-flex h-7 items-center gap-1.5 text-[13px] font-[550] text-tag-green-ink">
            <CheckCircleIcon size={16} weight="fill" className="text-green" />
            {t('chosen', { who: chosen.who, name: chosen.name })}
          </span>
        ) : (
          onChoose && (
            <Button size="sm" onClick={onChoose}>
              {t('chooseThis')}
            </Button>
          )
        )}
      </div>
    </li>
  );
}

/** Where a model stands. Its reason shows on hover, and opens on click or touch. */
function Position({ stand: { agentId, stand, reason } }: { stand: StandOf }) {
  const t = useT('chat');
  const { name, vendor } = useWho()(agentId);
  const look = cn(
    HIT,
    'inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 rounded-md pr-2 pl-[3px] text-[13px] font-[550] whitespace-nowrap',
    TAG_CLASS[STAND_COLOR[stand]],
  );
  const inside = (
    <>
      <Avatar of={vendor} size={18} />
      <span className="sr-only">{name}</span>
      {t(`stand.${stand}`)}
    </>
  );
  if (!reason) return <span className={look}>{inside}</span>;
  return (
    <Popover
      side="top"
      className="max-w-80 px-3 py-2 text-sm"
      trigger={
        <ReasonButton tip={reason} className={look}>
          {inside}
        </ReasonButton>
      }
    >
      <p className="font-semibold">{name}</p>
      <p className="mt-0.5 text-soft">{reason}</p>
    </Popover>
  );
}

const ReasonButton = ({ tip, ...p }: ComponentProps<'button'> & { tip: string }) => (
  <Tip side="top" label={tip}>
    <button type="button" {...p} />
  </Tip>
);

/** A decision that is none of the options. The text stays if the server refuses it. */
function OwnWords({
  question,
  title,
  onDecide,
}: {
  question: Question;
  title: string;
  onDecide: (decision: DecisionInput) => void;
}) {
  const t = useT('chat');
  const [text, setText] = useKept(`decision:${question.number}`, '');
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onDecide({ text }), setText('');
  };
  const keys = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  };
  return (
    <form onSubmit={send} className="mt-3 flex items-end gap-2">
      <Textarea
        aria-label={title}
        placeholder={title}
        rows={1}
        maxLength={MAX_TEXT}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={keys}
      />
      <Button type="submit" disabled={!text.trim()}>
        {t('decide')}
      </Button>
    </form>
  );
}

/* ---------- The rest, on demand ---------- */

function More({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useSmoothHeight<HTMLDivElement>(open);
  return (
    <div ref={box}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="-ml-1.5 inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-left text-[13px] font-[550] text-soft transition-colors duration-100 hover:bg-hover hover:text-ink pointer-coarse:min-h-10"
      >
        <CaretRightIcon
          size={12}
          weight="bold"
          className={cn('shrink-0 transition-transform duration-150', open && 'rotate-90')}
        />
        {title}
      </button>
      {open && <div className="prose animate-fade pt-0.5 pb-2 pl-2.5 text-sm">{children}</div>}
    </div>
  );
}

/** What a single model would never have given: what each one gave up, why, and who had objected. */
function GaveUp({ d }: { d: Debate }) {
  const t = useT('chat');
  const common = useT('common');
  const who = useWho();
  const moved = d.turns.filter((x) => x.kind === 'last_word' && x.dropped.length);
  if (!moved.length) return null;
  return (
    <More title={t('gaveUp', { count: moved.reduce((n, x) => n + x.dropped.length, 0) })}>
      <ul>
        {moved.flatMap((x) =>
          x.dropped.map((i) => (
            <li key={x.id + i.what}>
              <strong>{who(x.agentId).name}</strong> <s className="text-soft">{i.what}</s> {i.because}{' '}
              {i.movedBy && common('movedBy', { name: who(i.movedBy).name })}
            </li>
          )),
        )}
      </ul>
    </More>
  );
}

function Disagreements({ result }: { result: DebateResult }) {
  const t = useT('chat');
  const who = useWho();
  if (!result.disagreements.length) return null;
  return (
    <More title={t('disagree', { count: result.disagreements.length })}>
      {result.disagreements.map((x) => (
        <div key={x.about}>
          <p className="font-semibold">{x.about}</p>
          <ul>
            {x.sides.map((side) => (
              <li key={side.view}>
                <strong>{side.agentIds.map((id) => who(id).name).join(', ')}</strong> {side.view}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </More>
  );
}
