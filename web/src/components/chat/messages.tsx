'use client';

import { type ComponentProps, Fragment, type ReactNode, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { Button } from '@/components/ui/controls';
import { Avatar } from '@/components/ui/display';
import { Tip } from '@/components/ui/overlay';
import { useAuthor, useUndecide, useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useDates, useT } from '@/lib/i18n';
import type { Debate, Question, Turn } from '@/lib/types';
import { Dots, Notice } from './bits';
import { DebateCard } from './debate-card';

/** What people asked and added, a card for each debate, and the decision, in the order they came. */
export function Conversation({
  question,
  open,
  onOpen,
}: {
  question: Question;
  /** The debate whose exchanges are beside the conversation. */
  open?: string;
  onOpen: (debate: string) => void;
}) {
  const t = useT('chat');
  const author = useAuthor();
  const { debates, decision, decidedAt } = question;
  // The decision stays where it was taken, between two debates or after the last one.
  const after = decision === null ? -1 : debates.findLastIndex((d) => d.createdAt <= (decidedAt ?? 0));
  return (
    <>
      <Message of={author(question.askedBy)} at={question.createdAt}>
        <p className="font-semibold wrap-anywhere">{question.title}</p>
        <Long text={question.context} />
      </Message>
      {decision !== null && after < 0 && <Decision question={question} />}
      {debates.map((d, i) => (
        <Fragment key={d.id}>
          {(i > 0 || d.text) && (
            <Message of={author(d.askedBy)} at={d.createdAt}>
              {d.agentIds.length === 1 && <Mention id={d.agentIds[0]!} />}
              <Long text={d.text || t('askedAgain', { who: author(d.askedBy).who })} />
            </Message>
          )}
          {d.agentIds.length === 1 ? (
            d.turns.map((turn) => <Said key={turn.id} turn={turn} stoppedBy={d.stoppedBy} />)
          ) : (
            <Message id={d.id} of="all" name={t('debate')} at={d.createdAt}>
              <DebateCard
                question={question}
                debate={d}
                last={i === debates.length - 1}
                opened={open === d.id}
                onOpen={() => onOpen(d.id)}
              />
            </Message>
          )}
          {i === after && <Decision question={question} />}
        </Fragment>
      ))}
    </>
  );
}

/** What was decided. Another option, or other words, replace it. */
function Decision({ question }: { question: Question }) {
  const t = useT('chat');
  const common = useT('common');
  const undecide = useUndecide(question);
  const author = useAuthor()(question.decidedBy);
  return (
    <Message of={author} at={question.decidedAt}>
      <div className="mt-1 mb-1 flex max-w-[720px] items-start gap-3 rounded-lg bg-tag-green px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-tag-green-ink">
            {common('decided', { who: author.who, name: author.name })}
          </p>
          <p className="mt-0.5 font-semibold whitespace-pre-line wrap-anywhere">{question.decision}</p>
        </div>
        {question.deletedAt === null && (
          <Button size="sm" loading={undecide.isPending} onClick={() => undecide.mutate()}>
            {t('undecide')}
          </Button>
        )}
      </div>
    </Message>
  );
}

/** Every message of a debate, round by round. `step`: how many have spoken, while it is played again. */
export function Exchanges({ debate, step }: { debate: Debate; step?: number }) {
  const t = useT('chat');
  const turns = step === undefined ? debate.turns : debate.turns.slice(0, step + 1);
  return (
    <>
      {turns.map((turn, i) => (
        <Fragment key={turn.id}>
          {turn.round !== turns[i - 1]?.round && (
            <Mark>
              {turn.kind === 'first'
                ? t('round.first')
                : turn.kind === 'last_word'
                  ? t('round.last')
                  : t('round.attack', { round: turn.round })}
            </Mark>
          )}
          <Said turn={turn} waiting={i === step} />
        </Fragment>
      ))}
      {debate.status === 'concluding' && (
        <Message of="all" name={t('debate')}>
          <p className="text-soft">
            {t('concluding')}
            <Dots />
          </p>
        </Message>
      )}
    </>
  );
}

/** Heading set on a rule. */
const Mark = ({ children }: { children: ReactNode }) => (
  <h3 className="flex items-center gap-3 px-4 pt-4 pb-1 text-[13px] font-semibold">
    {children}
    <span aria-hidden className="h-px flex-1 bg-line" />
  </h3>
);

const Mention = ({ id }: { id: string }) => <span className="mention">@{useWho()(id).name}</span>;

/** `of`: a person, all the models together, or the company of one of them. A person brings their name. */
function Message({
  id,
  of,
  name = typeof of === 'object' ? of.name : '',
  at,
  children,
}: {
  id?: string;
  of: ComponentProps<typeof Avatar>['of'];
  name?: string;
  at?: number | null;
  children: ReactNode;
}) {
  const { time, date } = useDates();
  return (
    <article
      id={id}
      aria-label={name}
      className={cn(
        'flex animate-fade gap-2.5 px-4 pt-2 pb-[3px] transition-colors duration-100',
        of !== 'all' && 'hover:bg-side',
      )}
    >
      <Avatar of={of} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-2 leading-[22px]">
          <span className="truncate text-[15px] font-semibold">{name}</span>
          {at && (
            <Tip label={date(at)} side="top">
              <time dateTime={new Date(at).toISOString()} className="shrink-0 text-xs text-faint">
                {time(at)}
              </time>
            </Tip>
          )}
        </p>
        <div className="text-[15px] leading-[22px]">{children}</div>
      </div>
    </article>
  );
}

/**
 * What a model says in one round. `waiting`: it is about to speak, in a debate that is played again. `stoppedBy`: who
 * stopped a model asked alone, as no card says it.
 */
function Said({ turn, waiting, stoppedBy = null }: { turn: Turn; waiting?: boolean; stoppedBy?: string | null }) {
  const t = useT('chat');
  const common = useT('common');
  const who = useWho();
  const author = useAuthor();
  const { name, vendor } = who(turn.agentId);
  const { against, claim } = turn;
  if (waiting || (!claim && !against && !turn.text && turn.endedAt === null))
    return (
      <Message of={vendor} name={name}>
        <p className="text-soft">
          {t(turn.kind === 'attack' ? 'agent.reading' : 'agent.thinking', { name })}
          <Dots />
        </p>
      </Message>
    );
  return (
    <Message of={vendor} name={name} at={turn.endedAt ?? turn.createdAt}>
      <div className="prose">
        {claim && <p className="font-semibold">{claim}</p>}
        {against && (
          <>
            <p>
              <Mention id={against.agentId} />{' '}
              {against.quote && <span className="text-soft">{t('quote', { text: against.quote })}</span>}
            </p>
            <p className="font-semibold">{against.why}</p>
          </>
        )}
      </div>
      <Markdown text={turn.text} />
      {turn.dropped.length > 0 && (
        <div className="prose mt-1.5">
          <p>{t('givesUp')}</p>
          <ul>
            {turn.dropped.map((d) => (
              <li key={d.what}>
                <s className="text-soft">{d.what}</s> {d.because}{' '}
                {d.movedBy && common('movedBy', { name: who(d.movedBy).name })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {turn.status === 'error' && (
        <Notice tone="error">
          {t('agent.silent', { name })}. {turn.error && noteText(turn.error)}
        </Notice>
      )}
      {turn.status === 'stopped' && (
        <Notice tone="quiet">
          {stoppedBy ? t('answerStoppedBy', { name: author(stoppedBy).name }) : t('answerStopped')}
        </Notice>
      )}
    </Message>
  );
}

/** What a person wrote. A long text shows its beginning. */
function Long({ text }: { text: string }) {
  const t = useT('chat');
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const long = text.length > 900;
  return (
    <>
      <div className={cn(long && !open && 'max-h-[220px] overflow-hidden')}>
        <Markdown text={text} />
      </div>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="-ml-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-blue-ink transition-colors duration-100 hover:bg-active"
        >
          {open ? t('showLess') : t('showMore')}
        </button>
      )}
    </>
  );
}
