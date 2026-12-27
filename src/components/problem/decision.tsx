'use client';

import { useState } from 'react';
import { Markdown } from '@/components/chat/markdown';
import { Button, Textarea } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { type ProblemPatch, usePatchProblem } from '@/lib/client/api';
import type { ProblemDetail } from '@/lib/types';

const date = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function Decision({ problem }: { problem: ProblemDetail }) {
  const patch = usePatchProblem();
  const [draft, setDraft] = useState<string | null>(null);
  const decided = problem.status === 'decide';

  const submit = (extra: ProblemPatch) =>
    patch.mutate(
      { id: problem.id, decision: (draft ?? '').trim(), ...extra },
      { onSuccess: () => (setDraft(null), toast.ok(extra.status ? 'Problème marqué décidé.' : 'Décision enregistrée.')) },
    );

  return (
    <section aria-labelledby="decision" className="mt-14">
      <header className="flex min-h-8 flex-wrap items-center gap-x-3">
        <h2 id="decision" className="text-xl font-[650]">Décision</h2>
        {problem.decidedAt && <time dateTime={new Date(problem.decidedAt).toISOString()} className="text-[13px] text-soft">{date.format(problem.decidedAt)}</time>}
        {draft === null && problem.decision && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setDraft(problem.decision)}>Modifier</Button>}
      </header>
      {draft !== null ? (
        <form
          className="mt-2 animate-fade"
          onSubmit={(e) => (e.preventDefault(), submit({}))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit({});
            if (e.key !== 'Escape') return;
            e.preventDefault();
            if (draft === problem.decision) setDraft(null);
          }}
        >
          <Textarea autoFocus aria-label="Décision" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Ce qui est décidé, pourquoi, et qui fait quoi. Markdown accepté." className="min-h-24 text-base" />
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setDraft(null)}>Annuler</Button>
            <Button type="submit" variant={decided ? 'primary' : 'secondary'} loading={patch.isPending && !patch.variables?.status} disabled={patch.isPending}>Enregistrer</Button>
            {!decided && (
              <Button variant="primary" loading={patch.isPending && !!patch.variables?.status} disabled={patch.isPending} onClick={() => submit({ status: 'decide' })}>
                Enregistrer et marquer décidé
              </Button>
            )}
          </div>
        </form>
      ) : problem.decision ? (
        <Markdown text={problem.decision} className="mt-2 text-base" />
      ) : (
        <button type="button" onClick={() => setDraft('')} className="-mx-2 mt-1 w-[calc(100%+16px)] rounded-md px-2 py-1.5 text-left text-base text-faint hover:bg-hover">
          Écrire la décision
        </button>
      )}
    </section>
  );
}
