'use client';

import { useState } from 'react';
import { useFormatter } from 'use-intl';
import { Markdown } from '@/components/chat/markdown';
import { Button, Textarea } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { usePatchProblem } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { useLabels } from '@/lib/labels';
import { isComposing } from '@/lib/platform';
import type { ProblemDetail, ProblemPatch } from '@/lib/types';
import { useDraft, useFocusBack } from './kept';

export function Decision({ problem }: { problem: ProblemDetail }) {
  const t = useT('problem');
  const c = useT('common');
  const format = useFormatter();
  const patch = usePatchProblem();
  const [draft, setDraft] = useDraft<{ start: string; text: string } | null>(`decision:${problem.id}`, null);
  // A draft found on loading does not take the focus: the page would scroll by itself.
  const [fresh, setFresh] = useState(false);
  const edit = useFocusBack(!!draft);
  const { status, statuses } = useLabels();
  const { kind } = status(problem.status);
  const decided = kind === 'decided';
  /** Where "Save and mark as decided" puts the problem. */
  const target = statuses.find((s) => s.kind === 'decided');
  // Without a decision yet, the chosen solution is its first draft.
  const chosen = problem.solutions.find((s) => s.status === 'chosen')?.title ?? '';
  const open = () => (setFresh(true), setDraft(() => ({ start: problem.decision, text: problem.decision || chosen })));
  const close = () => setDraft(() => null);

  // mutateAsync: what follows happens even if the page was left in the meantime.
  const submit = (extra: ProblemPatch) => {
    if (!draft || patch.isPending) return;
    patch
      .mutateAsync({ id: problem.id, decision: draft.text.trim(), seen: { decision: problem.decision }, ...extra })
      .then(
        () => (
          close(),
          toast.ok(extra.status && target ? t('decision.decided', { status: target.name }) : t('decision.saved'))
        ),
        () => {},
      );
  };

  // A text being written stays on screen, even if a colleague changes the status.
  if (problem.archivedAt ? !problem.decision : !draft && !decided && kind !== 'to_decide' && !problem.decision)
    return null;

  return (
    <section aria-labelledby="decision" className="mt-14">
      <header className="flex min-h-8 flex-wrap items-center gap-x-3">
        <h2 id="decision" className="text-2xl font-[650] tracking-[-0.01em]">
          {t('decision.title')}
        </h2>
        {problem.decidedAt && (
          <time dateTime={new Date(problem.decidedAt).toISOString()} className="text-[13px] text-soft">
            {format.dateTime(problem.decidedAt, { day: 'numeric', month: 'long', year: 'numeric' })}
          </time>
        )}
        {!draft && problem.decision && !problem.archivedAt && (
          <Button ref={edit} size="sm" variant="ghost" className="ml-auto" onClick={open}>
            {t('edit')}
          </Button>
        )}
      </header>
      {draft && !problem.archivedAt ? (
        <form
          className="mt-2 animate-fade"
          onSubmit={(e) => (e.preventDefault(), submit({}))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit({});
            if (e.key !== 'Escape' || isComposing(e)) return;
            e.preventDefault();
            if (draft.text === (draft.start || chosen)) close();
          }}
        >
          <Textarea
            autoFocus={fresh}
            aria-label={t('decision.title')}
            value={draft.text}
            onChange={(e) => setDraft((d) => d && { ...d, text: e.target.value })}
            placeholder={t('decision.placeholder')}
            className="min-h-24 text-base"
          />
          {problem.decision !== draft.start && !patch.isPending && (
            <p role="status" className="mt-1 text-[13px] text-soft">
              {t('decision.clash')}
            </p>
          )}
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={close}>
              {c('cancel')}
            </Button>
            <Button
              type="submit"
              variant={decided ? 'primary' : 'secondary'}
              loading={patch.isPending && !patch.variables?.status}
              disabled={patch.isPending}
            >
              {c('save')}
            </Button>
            {!decided && target && (
              <Button
                variant="primary"
                loading={patch.isPending && !!patch.variables?.status}
                disabled={patch.isPending}
                onClick={() => submit({ status: target.id })}
              >
                {t('decision.saveAndDecide')}
              </Button>
            )}
          </div>
        </form>
      ) : problem.decision ? (
        <Markdown text={problem.decision} className="mt-2 text-base" />
      ) : (
        <button
          ref={edit}
          type="button"
          onClick={open}
          className="-mx-2 mt-1 w-[calc(100%+16px)] rounded-md px-2 py-1.5 text-left text-base text-faint hover:bg-hover pointer-coarse:py-2"
        >
          {t('decision.write')}
        </button>
      )}
    </section>
  );
}
