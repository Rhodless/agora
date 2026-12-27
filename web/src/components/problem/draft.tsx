'use client';

import { ArrowCounterClockwiseIcon, SparkleIcon, StopIcon } from '@phosphor-icons/react';
import { type FormEvent, type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { Dots, Elapsed, Notice } from '@/components/chat/bits';
import { Markdown } from '@/components/chat/markdown';
import { Button, HIT, Input, Switch, Textarea } from '@/components/ui/controls';
import { ActorAvatar } from '@/components/ui/display';
import { useAgents, useCloseDraft, useDirectory, usePatchProblem, useStartDraft, useUndoDraft } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useT } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import { Link } from '@/lib/router';
import type { Draft, ProblemDetail } from '@/lib/types';
import type { PageEditorHandle } from './body';
import { useWriters, WriterPicker } from './draft-agents';
import { stateOf } from './draft-state';
import { useDraft } from './kept';
import { Reveal } from './reveal';

/**
 * Having an agent write the page: the request, what the agent is doing, its questions and the way back. One line of it
 * lives in the space above the text, which is there anyway: it comes and goes without moving the page.
 */
export function PageDraft({
  problem: p,
  body,
  untouched,
  empty,
  open,
  onOpen,
}: {
  problem: ProblemDetail;
  body: RefObject<PageEditorHandle | null>;
  /** Neither title nor text: the request shows by itself. */
  untouched: boolean;
  /** No text yet, saved or being typed: an agent can write the page. */
  empty: boolean;
  /** Asked for by the person. */
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const t = useT('problem.draft');
  const chat = useT('chat');
  const c = useT('common');
  const { name } = useDirectory();
  const { draft } = p;
  const { writing, left, ended } = stateOf(p);
  // null: the sentence of a draft that did not finish, or nothing.
  const [typed, setTyped] = useDraft<string | null>(`write:${p.id}`, null);
  const prompt = typed ?? (ended ? draft!.prompt : '');
  const start = useStartDraft();
  const close = useCloseDraft();
  const undo = useUndoDraft();
  const link = useRef<HTMLButtonElement>(null);
  const line = useRef<HTMLParagraphElement>(null);

  // The form that sent the request is gone: the focus goes to the line that says what happens.
  const sent = useRef(false);
  useEffect(() => {
    if (writing && sent.current) line.current?.focus({ preventScroll: true });
    sent.current = false;
  }, [writing]);
  const send = async (v: Pick<Parameters<typeof start.mutate>[0], 'agentId' | 'prompt' | 'solutions' | 'answers'>) => {
    // The server refuses a page that has text, and gives the agent the one it knows.
    await body.current?.flush();
    sent.current = true;
    await start.mutateAsync({ problemId: p.id, ...v });
  };

  const skip = async () => {
    try {
      await close.mutateAsync(p.id);
      // After a failure, this gives back the page it was improving, which has the same questions.
      if (ended) await close.mutateAsync(p.id);
      line.current?.focus({ preventScroll: true });
    } catch {
      // The toast has said why.
    }
  };

  const asking = empty && !writing && (open || untouched || ended || !!prompt.trim());
  const who = draft && name(draft.agentId);

  return (
    <>
      <div className="absolute inset-x-0 -top-10 flex h-7 items-center gap-2">
        {writing || draft?.undoable ? (
          <>
            <ActorAvatar kind="agent" id={draft!.agentId} size={18} />
            <p ref={line} role="status" tabIndex={-1} className="flex min-w-0 items-center text-soft outline-none">
              <span className="truncate">
                {t(writing ? (p.body ? 'rewriting' : 'writing') : 'wrote', { name: who! })}
              </span>
              {writing && <Dots />}
            </p>
            {writing ? (
              <>
                <Elapsed key={draft!.createdAt} from={draft!.createdAt} />
                <Button
                  size="sm"
                  variant="ghost"
                  loading={close.isPending}
                  onClick={() => {
                    line.current?.focus({ preventScroll: true });
                    close.mutate(p.id, { onSuccess: () => empty && onOpen(true) });
                  }}
                >
                  <StopIcon size={14} weight="fill" className="text-soft" /> {chat('stop')}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                loading={undo.isPending}
                onClick={() =>
                  // The sentence comes back with the empty page: it can be said better.
                  undo.mutate(p.id, {
                    onSuccess: (now) => !now.body && (setTyped(() => draft!.prompt), onOpen(true)),
                  })
                }
              >
                <ArrowCounterClockwiseIcon size={14} weight="bold" className="text-soft" /> {c('undo')}
              </Button>
            )}
          </>
        ) : (
          empty &&
          !asking && (
            <button
              ref={link}
              type="button"
              onClick={() => onOpen(true)}
              className={cn(
                HIT,
                '-ml-1.5 flex h-7 animate-fade items-center gap-2 rounded-md px-1.5 text-soft transition-colors duration-100 hover:bg-hover hover:text-ink active:bg-active',
              )}
            >
              <SparkleIcon size={16} weight="fill" className="text-icon" /> {t('open')}
            </button>
          )
        )}
      </div>

      <Reveal open={asking}>
        <Request
          text={prompt}
          autoFocus={open}
          error={draft?.status === 'error' && !left ? draft.error : null}
          loading={start.isPending}
          onText={(v) => setTyped(() => v)}
          onClose={() => {
            onOpen(false);
            requestAnimationFrame(() => link.current?.focus());
          }}
          onSend={(agentId, solutions) =>
            void send({ agentId, prompt: prompt.trim(), solutions, answers: [] }).then(
              () => (setTyped(() => null), onOpen(false)),
              () => {},
            )
          }
        />
      </Reveal>
      {left && <Left problem={p} draft={draft!} body={body} onDelete={() => empty && setTyped(() => draft!.prompt)} />}
      <Reveal open={!writing && !!draft?.questions.length}>
        {draft && (
          <Questions
            problemId={p.id}
            draft={draft}
            improving={start.isPending}
            skipping={close.isPending}
            onSkip={() => void skip()}
            onImprove={(agentId, answers) =>
              // Its ideas change with the answers, if it had any. Those people have touched stay.
              void send({
                agentId,
                prompt: draft.prompt,
                solutions: p.solutions.some((s) => s.authorId === draft.agentId),
                answers,
              }).catch(() => {})
            }
          />
        )}
      </Reveal>
    </>
  );
}

function Request({
  text,
  autoFocus,
  error,
  loading,
  onText,
  onClose,
  onSend,
}: {
  text: string;
  autoFocus: boolean;
  error: Draft['error'];
  loading: boolean;
  onText: (v: string) => void;
  onClose: () => void;
  onSend: (agentId: string, solutions: boolean) => void;
}) {
  const t = useT('problem.draft');
  const writers = useWriters();
  const { writer } = writers;
  const [solutions, setSolutions] = useState(true);
  if (!useAgents().data) return null;
  const nobody = <NoWriter off={!writers.agents.length} />;
  // A sentence stays on screen: the only agent can reach its limit while it writes.
  if (!writer && !text.trim()) return <p className="mb-6 rounded-lg bg-wash px-4 py-3 text-soft">{nobody}</p>;
  const submit = () => !loading && writer && text.trim() && onSend(writer.id, solutions);
  return (
    <form
      className="mb-6"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {error && (
        <div className="mb-2">
          <Notice tone="error">{noteText(error)}</Notice>
        </div>
      )}
      <div className="rounded-lg border border-line-strong transition-colors duration-100 focus-within:border-blue">
        <Textarea
          autoFocus={autoFocus}
          aria-label={t('field')}
          placeholder={t('placeholder')}
          maxLength={4000}
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (isComposing(e)) return;
            if (e.key === 'Escape' && !text.trim()) onClose();
            if (e.key !== 'Enter' || e.shiftKey) return;
            e.preventDefault();
            submit();
          }}
          className="max-h-[40vh] overflow-y-auto bg-transparent px-3 pt-2.5 text-[15px] shadow-none focus:shadow-none"
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-1.5 pb-1.5">
          {writer ? (
            <WriterPicker writers={writers} writer={writer} />
          ) : (
            <p className="px-1.5 text-[13px] text-soft">{nobody}</p>
          )}
          {/* Together: when the line is too short for all three, they go under the agent. */}
          <span className="ml-auto flex items-center gap-3">
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the switch is a button, which a label can hold. */}
            <label className="flex items-center gap-2 text-[13px] text-soft">
              {t('solutions')}
              <Switch label={t('solutions')} checked={solutions} onCheckedChange={setSolutions} />
            </label>
            <Button type="submit" size="sm" variant="primary" loading={loading} disabled={!writer || !text.trim()}>
              {t('write')}
            </Button>
          </span>
        </div>
      </div>
    </form>
  );
}

function NoWriter({ off }: { off: boolean }) {
  return useT('problem').rich(off ? 'ask.off' : 'ask.unavailable', {
    link: (words: ReactNode) => (
      <Link href="/settings/agents" className="text-blue-ink underline underline-offset-2">
        {words}
      </Link>
    ),
  });
}

/** What was written without reaching the page. On an empty page it is drawn in its place, otherwise here. */
function Left({
  problem: p,
  draft,
  body,
  onDelete,
}: {
  problem: ProblemDetail;
  draft: Draft;
  body: RefObject<PageEditorHandle | null>;
  onDelete: () => void;
}) {
  const t = useT('problem.draft');
  const chat = useT('chat');
  const c = useT('common');
  const { name } = useDirectory();
  const close = useCloseDraft();
  const patch = usePatchProblem();
  const [adding, setAdding] = useState(false);
  const drop = async (add: boolean) => {
    setAdding(add);
    try {
      await close.mutateAsync(p.id);
      if (add) {
        if (draft.title && !p.title) patch.mutate({ id: p.id, title: draft.title });
        await body.current?.append(draft.text);
      } else onDelete();
    } catch {
      // The toast has said why, and the text is still here.
    }
  };
  return (
    <div className="mb-6 animate-fade">
      <Notice
        tone={draft.error ? 'error' : 'quiet'}
        action={
          <span className="flex gap-2">
            <Button size="sm" variant="ghost" loading={close.isPending && !adding} onClick={() => void drop(false)}>
              {c('delete')}
            </Button>
            <Button size="sm" loading={close.isPending && adding} onClick={() => void drop(true)}>
              {chat('addToPage')}
            </Button>
          </span>
        }
      >
        {draft.error
          ? t('kept', { error: noteText(draft.error) })
          : t(draft.status === 'stopped' ? 'stopped' : 'overtaken', { name: name(draft.agentId) })}
      </Notice>
      {!!p.body && (
        <div className="mt-2 max-h-72 overflow-y-auto rounded-md border border-line px-4 py-3">
          <Markdown text={draft.text} />
        </div>
      )}
    </div>
  );
}

function Questions({
  problemId,
  draft,
  improving,
  skipping,
  onSkip,
  onImprove,
}: {
  problemId: string;
  draft: Draft;
  improving: boolean;
  skipping: boolean;
  onSkip: () => void;
  onImprove: (agentId: string, answers: { question: string; answer: string }[]) => void;
}) {
  const t = useT('problem.draft');
  const words = useT('problem.votes');
  const { name } = useDirectory();
  const { agents, writer } = useWriters();
  const id = useId();
  // They stay once sent: the questions come back when the agent fails.
  const [answers, setAnswers] = useDraft<Record<string, string>>(`answers:${problemId}`, {});
  // What folds keeps its questions until it is gone.
  const [questions, setQuestions] = useState(draft.questions);
  if (draft.questions.length && draft.questions !== questions) setQuestions(draft.questions);
  const given = questions.flatMap(({ question }) => {
    const answer = answers[question]?.trim();
    return answer ? [{ question, answer }] : [];
  });
  const set = (question: string, v: string) => setAnswers((all) => ({ ...all, [question]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (improving || !given.length) return;
    // The same agent, or the usual one when it is gone.
    const same = agents.find((a) => a.id === draft.agentId && a.available);
    onImprove((same ?? writer)?.id ?? draft.agentId, given);
  };
  return (
    <form onSubmit={submit} className="mb-6 rounded-lg bg-wash px-4 py-3.5">
      {draft.status === 'error' && draft.error && (
        <div className="mb-3">
          <Notice tone="error">{noteText(draft.error)}</Notice>
        </div>
      )}
      <p className="text-soft">{t('questions', { name: name(draft.agentId), count: questions.length })}</p>
      {questions.map(({ question, suggestions }, i) => {
        const answer = answers[question] ?? '';
        return (
          <div key={question} role="group" aria-labelledby={`${id}-${i}`} className="mt-4">
            <div id={`${id}-${i}`} className="font-[550]">
              <Markdown text={question} />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5 pointer-coarse:gap-2.5">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed={answer === s}
                  onClick={() => set(question, answer === s ? '' : s)}
                  className="min-h-7 rounded-full bg-paper px-2.5 py-1 text-left text-[13px] shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover aria-pressed:bg-blue-wash aria-pressed:text-blue-ink aria-pressed:shadow-[inset_0_0_0_1px_var(--color-blue)] pointer-coarse:min-h-10 pointer-coarse:px-3.5"
                >
                  {s}
                </button>
              ))}
              <Input
                aria-label={t('answerTo', { question })}
                placeholder={t('answer')}
                maxLength={1000}
                value={suggestions.includes(answer) ? '' : answer}
                onChange={(e) => set(question, e.target.value)}
                className="h-7 min-w-44 flex-1 rounded-full px-3 text-[13px]"
              />
            </div>
          </div>
        );
      })}
      <div className="mt-4 flex gap-2">
        <Button type="submit" size="sm" variant="primary" loading={improving} disabled={!given.length || skipping}>
          {t('improve')}
        </Button>
        <Button size="sm" variant="ghost" loading={skipping} disabled={improving} onClick={onSkip}>
          {words('skip')}
        </Button>
      </div>
    </form>
  );
}
