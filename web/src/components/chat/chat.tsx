'use client';

import { ArrowLeftIcon, DownloadSimpleIcon, PlayIcon, SkipForwardIcon, TrashIcon, XIcon } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { Page } from '@/components/page';
import { button, IconButton } from '@/components/ui/controls';
import { State } from '@/components/ui/display';
import { Tip } from '@/components/ui/overlay';
import { exportUrl, useDeleteQuestion } from '@/lib/client/api';
import { useMedia } from '@/lib/client/use-media';
import { cn } from '@/lib/cn';
import { isRunning, readingTime } from '@/lib/debate';
import { useT } from '@/lib/i18n';
import { Link, navigate } from '@/lib/router';
import type { Debate, Question } from '@/lib/types';
import { Composer } from './composer';
import { Conversation, Exchanges } from './messages';
import { Scroller } from './scroller';

/**
 * `/q/12`: the conversation, with a card for each debate, and beside it everything the models said to each other. In a
 * narrow window, the exchanges come over the conversation.
 */
export function Chat({ question }: { question: Question }) {
  const t = useT('chat');
  const narrow = useMedia('(width < 1180px)');
  const remove = useDeleteQuestion();
  const last = question.debates.at(-1);
  const debates = question.debates.filter((d) => d.agentIds.length > 1);
  /** The debate whose exchanges are open. `null`: the person has closed them. */
  const [chosen, setChosen] = useState<string | null>();
  // A debate that begins opens by itself.
  const [begun, setBegun] = useState(last?.id);
  if (last && last.id !== begun) setBegun(last.id), setChosen(undefined);
  const open = chosen === undefined ? (narrow ? undefined : debates.at(-1)) : debates.find((d) => d.id === chosen);

  return (
    <Page
      title={question.title}
      heading={
        <>
          <Link href="/" className="shrink-0 rounded-md px-1.5 py-0.5 text-soft hover:bg-hover max-md:hidden">
            {t('questions')}
          </Link>
          <span aria-hidden className="text-faint max-md:hidden">
            /
          </span>
          <h1 className="truncate font-[550]">{question.title}</h1>
          <span className="flex max-md:hidden">
            <State state={question.state} />
          </span>
        </>
      }
      actions={
        <>
          <Tip label={t('download')}>
            <a
              href={exportUrl(question)}
              download
              aria-label={t('download')}
              className={button('quiet', 'w-7 px-0', 'sm')}
            >
              <DownloadSimpleIcon size={18} weight="fill" />
            </a>
          </Tip>
          {question.deletedAt === null && (
            <IconButton label={t('delete')} onClick={() => (remove.mutate(question), navigate('/'))}>
              <TrashIcon size={18} weight="fill" />
            </IconButton>
          )}
        </>
      }
    >
      <div className="relative flex min-h-0 flex-1 overflow-clip">
        <section aria-label={t('conversation')} className="@container flex min-w-0 flex-1 flex-col">
          <Scroller
            id={question.debates.length + (question.decidedAt ?? 0)}
            // Their answer first: what can be chosen is under it.
            anchor={last?.result && (question.decidedAt ?? 0) < last.createdAt ? last.id : undefined}
            className="mx-auto w-full max-w-[880px] pt-5 pb-2"
          >
            <Conversation question={question} open={open?.id} onOpen={setChosen} />
          </Scroller>
          <div className="mx-auto w-full max-w-[880px] shrink-0 px-4 pb-1.5">
            <Composer question={question} />
          </div>
        </section>
        {open && (
          <Thread key={open.id} debate={open} overlay={narrow} onClose={() => setChosen(narrow ? undefined : null)} />
        )}
      </div>
    </Page>
  );
}

/** Everything the models said in a debate, round by round. */
function Thread({ debate, overlay, onClose }: { debate: Debate; overlay: boolean; onClose: () => void }) {
  const t = useT('chat');
  const replay = useReplay(debate);
  useEffect(() => {
    const press = (e: KeyboardEvent) => overlay && e.key === 'Escape' && !e.defaultPrevented && onClose();
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [overlay, onClose]);
  return (
    <aside
      aria-label={t('debate')}
      className={cn(
        '@container flex min-h-0 animate-fade flex-col bg-paper',
        overlay ? 'absolute inset-0 z-20' : 'w-[46%] max-w-[640px] shrink-0 border-l border-line',
      )}
    >
      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-line px-2.5">
        {overlay && (
          <IconButton label={t('back')} onClick={onClose}>
            <ArrowLeftIcon size={16} weight="bold" />
          </IconButton>
        )}
        <h2 className="min-w-0 flex-1 truncate px-1.5 font-semibold">{t('debate')}</h2>
        {!isRunning(debate) && debate.turns.length > 1 && (
          <IconButton label={replay.on ? t('skip') : t('replay')} onClick={replay.on ? replay.stop : replay.play}>
            {replay.on ? <SkipForwardIcon size={16} weight="fill" /> : <PlayIcon size={16} weight="fill" />}
          </IconButton>
        )}
        {!overlay && (
          <IconButton label={t('closeDebate')} onClick={onClose}>
            <XIcon size={14} weight="bold" />
          </IconButton>
        )}
      </header>
      {/* A finished debate reads from its first answers. */}
      <Scroller
        key={String(replay.on)}
        id={debate.id}
        start={isRunning(debate) || replay.on ? 'bottom' : 'top'}
        className="pt-1 pb-6"
      >
        <Exchanges debate={debate} step={replay.on ? replay.step : undefined} />
      </Scroller>
    </aside>
  );
}

/** Plays a debate again, one message after the other, at the pace of someone who reads. */
function useReplay(debate: Debate) {
  const [step, setStep] = useState<number | null>(null);
  const spoken = step ? debate.turns[step - 1] : undefined;
  const over = step !== null && step >= debate.turns.length;
  const time = spoken ? readingTime(spoken) : 900;
  useEffect(() => {
    if (step === null) return;
    const timer = setTimeout(() => setStep(over ? null : step + 1), time);
    return () => clearTimeout(timer);
  }, [step, over, time]);
  return { on: step !== null, step: step ?? 0, play: () => setStep(0), stop: () => setStep(null) };
}
