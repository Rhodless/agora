'use client';

import { useState } from 'react';
import { Markdown } from '@/components/chat/markdown';
import { Button, Textarea } from '@/components/ui/controls';
import { toast } from '@/components/ui/toast';
import { type ProblemPatch, usePatchProblem } from '@/lib/client/api';
import type { ProblemDetail } from '@/lib/types';
import { useFocusBack, useKept } from './kept';

const date = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

export function Decision({ problem }: { problem: ProblemDetail }) {
  const patch = usePatchProblem();
  const [draft, setDraft] = useKept<{ start: string; text: string } | null>(`agora:decision:${problem.id}`, null);
  // Un brouillon retrouvé au chargement ne prend pas le focus : la page défilerait toute seule.
  const [fresh, setFresh] = useState(false);
  const edit = useFocusBack(!!draft);
  const decided = problem.status === 'decide';
  const open = (text: string) => (setFresh(true), setDraft(() => ({ start: text, text })));
  const close = () => setDraft(() => null);

  // mutateAsync : la suite a lieu même si l'on a quitté la page entre-temps.
  const submit = (extra: ProblemPatch) => {
    if (!draft || patch.isPending) return;
    patch.mutateAsync({ id: problem.id, decision: draft.text.trim(), seen: { decision: problem.decision }, ...extra }).then(
      () => (close(), toast.ok(extra.status ? 'Problème marqué décidé' : 'Décision enregistrée')),
      () => {},
    );
  };

  // Une rédaction en cours reste à l'écran, même si un collègue change le statut.
  if (!draft && !decided && problem.status !== 'a_trancher' && !problem.decision) return null;

  return (
    <section aria-labelledby="decision" className="mt-14">
      <header className="flex min-h-8 flex-wrap items-center gap-x-3">
        <h2 id="decision" className="text-xl font-[650]">Décision</h2>
        {problem.decidedAt && <time dateTime={new Date(problem.decidedAt).toISOString()} className="text-[13px] text-soft">{date.format(problem.decidedAt)}</time>}
        {!draft && problem.decision && <Button ref={edit} size="sm" variant="ghost" className="ml-auto" onClick={() => open(problem.decision)}>Modifier</Button>}
      </header>
      {draft ? (
        <form
          className="mt-2 animate-fade"
          onSubmit={(e) => (e.preventDefault(), submit({}))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit({});
            if (e.key !== 'Escape') return;
            e.preventDefault();
            if (draft.text === draft.start) close();
          }}
        >
          <Textarea autoFocus={fresh} aria-label="Décision" value={draft.text} onChange={(e) => setDraft((d) => d && { ...d, text: e.target.value })} placeholder="Ce qui est décidé, pourquoi, et qui fait quoi. Markdown accepté." className="min-h-24 text-base" />
          {problem.decision !== draft.start && !patch.isPending && (
            <p role="status" className="mt-1 text-[13px] text-soft">Quelqu’un a modifié la décision pendant votre saisie. Enregistrer remplacera son texte par le vôtre.</p>
          )}
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={close}>Annuler</Button>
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
        <button ref={edit} type="button" onClick={() => open('')} className="-mx-2 mt-1 w-[calc(100%+16px)] rounded-md px-2 py-1.5 text-left text-base text-faint hover:bg-hover pointer-coarse:py-2">
          Écrire la décision
        </button>
      )}
    </section>
  );
}
