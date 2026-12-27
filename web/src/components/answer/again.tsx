'use client';

import { type FormEvent, useState } from 'react';
import { Markdown } from '@/components/markdown';
import { Button, button, Select, Textarea } from '@/components/ui/controls';
import { useAgents, useGoAgain, useWho } from '@/lib/client/api';
import { headline } from '@/lib/debate';
import { noteText, useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { useKept } from '@/lib/storage';
import type { Debate, Question } from '@/lib/types';
import { sendOnEnter } from './choices';
import { alone } from './column';
import { Fold, ONE_LINE } from './fold';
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
    again.mutate({ text, ...(who && { agentIds: [who] }) }, { onSuccess: () => setText('') });
  };
  return (
    <form onSubmit={send} className="flex flex-wrap items-start justify-end gap-2">
      <Textarea
        aria-label={t('fact')}
        rows={1}
        maxLength={8000}
        enterKeyHint="send"
        className="min-w-0 flex-1 max-md:basis-full"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={sendOnEnter}
      />
      <Select
        aria-label={t('who')}
        className="max-w-60 max-md:flex-1"
        value={who}
        onChange={(e) => setWho(e.target.value)}
      >
        <option value="">{t('everyone')}</option>
        {agents.map((a) => (
          <option key={a.id} value={a.id}>
            {t('only', { name: a.name })}
          </option>
        ))}
      </Select>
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
      <h1 className="mt-2 animate-rise text-[34px] leading-[1.2] font-[650] tracking-[-0.02em] text-pretty max-md:text-[27px]">
        {title}
      </h1>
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
  const { data: agents } = useAgents();
  if (question.deletedAt !== null) return null;
  if (debate.error?.code === 'debate_silent')
    return (
      <Link href="/settings" className={button(variant)}>
        {t('ended.seeSettings')}
      </Link>
    );
  // The same models, but for those that were removed since.
  const agentIds = debate.agentIds.filter((id) => agents?.some((a) => a.id === id && !a.deleted));
  return (
    <Button
      variant={variant}
      loading={again.isPending}
      onClick={() => again.mutate({ text: debate.text, ...(agentIds.length && { agentIds }) })}
    >
      {t('ended.startAgain')}
    </Button>
  );
}

/** The other times they were asked the same question, in order: what was added, and how it ended. */
export function Others({ question, debates }: { question: Question; debates: Debate[] }) {
  const t = useT('answer');
  const common = useT('common');
  const who = useWho();
  const end = useEnd();
  if (!debates.length) return null;
  return (
    <section className="mt-12">
      <h2 className="text-[20px] font-semibold">{t('others', { count: debates.length })}</h2>
      <div className="mt-3 divide-y divide-line border-y border-line">
        {debates.map((d) => {
          const answer = alone(d);
          return (
            <Fold
              key={d.id}
              className="w-full justify-between py-3"
              title={
                <span className="min-w-0">
                  <span className={`block font-[550] ${ONE_LINE}`}>{d.text || question.title}</span>
                  <span className={`block text-soft ${ONE_LINE}`}>
                    {d.result && `${common('theirAnswer')} ${d.result.answer}`}
                    {answer && `${t('answerOf', { name: who(answer.agentId).name })} ${headline(answer)}`}
                    {!d.result && !answer && end(d)}
                  </span>
                </span>
              }
            >
              {answer ? <Markdown text={answer.text} className="pb-6" /> : <Whole question={question} debate={d} />}
            </Fold>
          );
        })}
      </div>
    </section>
  );
}
