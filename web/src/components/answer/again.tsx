'use client';

import { type FormEvent, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { Button, button, Select, Textarea } from '@/components/ui/controls';
import { Fold, ONE_LINE } from '@/components/ui/display';
import { useAgents, useGoAgain, useWho } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { headline } from '@/lib/debate';
import { noteText, useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { useKept } from '@/lib/storage';
import { type Debate, MAX_TEXT, type Question } from '@/lib/types';
import { sendOnEnter } from './choices';
import { alone } from './column';
import { Headline } from './result';
import { Whole } from './whole';

/** Starts again with a fact or an objection. The stage then takes the screen by itself. */
export function GoAgain({ question }: { question: Question }) {
  const t = useT('answer');
  const agents = useAgents().data?.filter((a) => a.available) ?? [];
  const again = useGoAgain(question);
  const [text, setText] = useKept(`again:${question.number}`, '');
  const [who, setWho] = useState('');
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || again.isPending) return;
    // The stage may already have taken the place of this form when the answer comes.
    const sent = again.mutateAsync({ text, ...(who && { agentIds: [who] }) });
    sent.then(
      () => setText(''),
      () => {}, // Already said in a toast. The text stays.
    );
  };
  return (
    <form onSubmit={send} className="flex flex-wrap items-start justify-end gap-2">
      <Textarea
        aria-label={t('fact')}
        placeholder={t('factExample')}
        rows={1}
        maxLength={MAX_TEXT}
        enterKeyHint="send"
        className="min-w-0 flex-1 max-md:basis-full"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={sendOnEnter}
      />
      {agents.length > 1 && (
        <Select
          aria-label={t('who')}
          className="max-w-60 max-md:flex-1"
          value={who}
          onChange={(e) => setWho(e.target.value)}
        >
          <option value="">{t('everyone', { count: agents.length })}</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {t('only', { name: a.name })}
            </option>
          ))}
        </Select>
      )}
      <Button type="submit" loading={again.isPending} disabled={!text.trim()}>
        {t('go')}
      </Button>
    </form>
  );
}

/** Why a debate has no result, and what to do about it. */
export function Ended({ question, debate }: { question: Question; debate: Debate }) {
  const text = useEnd()(debate);
  // The first sentence says what happened, the rest what to do.
  const [title, rest] = text.split(/(?<=[.!?])\s(.*)/s);
  return (
    <>
      <Headline second={question.decision !== null}>{title}</Headline>
      <p className="mt-3 mb-5 text-soft">{rest}</p>
      <EndAction question={question} debate={debate} />
      <div className="mt-10">
        <Whole question={question} debate={debate} />
      </div>
    </>
  );
}

/** The same, above an older answer. */
export function EndNotice({ question, debate }: { question: Question; debate: Debate }) {
  const t = useT('answer');
  return (
    <div className="mb-5 flex items-center justify-between gap-4 rounded-[9px] bg-wash py-2 pr-2 pl-4 max-md:flex-col max-md:items-start max-md:p-4">
      <p>{debate.error ? noteText(debate.error) : t('ended.lastStopped')}</p>
      <EndAction question={question} debate={debate} variant="secondary" />
    </div>
  );
}

function useEnd() {
  const t = useT('answer');
  return (d: Debate) => (d.error ? noteText(d.error) : t('ended.stopped'));
}

function EndAction({
  question,
  debate,
  variant = 'primary',
}: {
  question: Question;
  debate: Debate;
  variant?: 'primary' | 'secondary';
}) {
  const t = useT('answer');
  const again = useGoAgain(question);
  const { data: agents = [] } = useAgents();
  if (question.deletedAt !== null) return null;
  // The same models, but for those that were removed since.
  const same = agents.filter((a) => debate.agentIds.includes(a.id) && !a.deleted);
  if (debate.error?.code === 'debate_silent' && !same.some((a) => a.available))
    return (
      <Link href="/settings" className={button(variant)}>
        {t('ended.seeSettings')}
      </Link>
    );
  return (
    <Button
      variant={variant}
      loading={again.isPending}
      onClick={() => again.mutate({ text: debate.text, ...(same.length && { agentIds: same.map((a) => a.id) }) })}
    >
      {t('ended.startAgain')}
    </Button>
  );
}

/** Another time they were asked the same question: what was added, and how it ended. It opens on what was said. */
export function Other({ question, debate, open }: { question: Question; debate: Debate; open?: boolean }) {
  const t = useT('answer');
  const common = useT('common');
  const who = useWho();
  const end = useEnd();
  const { result } = debate;
  const answer = alone(debate);
  return (
    <Fold
      open={open}
      className="w-full justify-between py-3"
      title={
        <span className="min-w-0">
          <span className={cn('block font-[550]', ONE_LINE)}>{debate.text || question.title}</span>
          <span className={cn('block text-soft', ONE_LINE)}>
            {result
              ? `${common('theirAnswer')} ${result.answer}`
              : answer
                ? `${t('answerOf', { name: who(answer.agentId).name })} ${headline(answer)}`
                : end(debate)}
          </span>
        </span>
      }
    >
      {answer ? <Markdown text={answer.text} className="pb-6" /> : <Whole question={question} debate={debate} />}
    </Fold>
  );
}
