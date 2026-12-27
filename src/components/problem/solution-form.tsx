'use client';

import { useState } from 'react';
import { Button, Field, Input, Textarea } from '@/components/ui/controls';
import type { SolutionInput } from '@/lib/client/api';
import type { Solution } from '@/lib/types';
import { changes, clashes, FIELDS, type SolutionDraft, type Values, valuesOf } from './edits';

const list = new Intl.ListFormat('fr-FR');

/** Ajout et modification d'une solution, à sa place dans la page. `current` : la solution telle qu'elle est maintenant. */
export function SolutionForm({ draft, current, action, loading, autoFocus, onChange, onSubmit, onCancel }: {
  draft: SolutionDraft; current?: Solution; action: string; loading: boolean; autoFocus: boolean; onChange: (d: SolutionDraft) => void; onSubmit: (v: SolutionInput) => void; onCancel: () => void;
}) {
  const { start, v } = draft;
  const [error, setError] = useState<string | null>(null);
  const bind = (key: keyof Values) => ({
    value: v[key],
    onChange: (e: { target: { value: string } }) => (onChange({ start, v: { ...v, [key]: e.target.value } }), setError(null)),
  });
  const clash = current && !loading ? clashes(draft, valuesOf(current)) : [];

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (loading) return;
        if (!v.title.trim()) return setError('Donnez un titre à la solution.');
        onSubmit(changes(draft));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.requestSubmit();
        // Échap ne jette jamais une saisie.
        if (e.key !== 'Escape') return;
        e.preventDefault();
        if (JSON.stringify(v) === JSON.stringify(start)) onCancel();
      }}
    >
      <Field label={FIELDS.title} error={error}>
        <Input autoFocus={autoFocus} big maxLength={300} aria-invalid={!!error || undefined} placeholder="Ce que vous proposez de faire" {...bind('title')} />
      </Field>
      <Field label={FIELDS.summary}>
        <Textarea placeholder="Comment cela marche, combien cela coûte, en combien de temps. Markdown accepté." {...bind('summary')} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={FIELDS.pros} hint="Un argument par ligne.">
          <Textarea {...bind('pros')} />
        </Field>
        <Field label={FIELDS.cons} hint="Un argument par ligne.">
          <Textarea {...bind('cons')} />
        </Field>
      </div>
      <Field label={FIELDS.compromise}>
        <Textarea placeholder="Ce sur quoi on cède pour que la solution passe" {...bind('compromise')} />
      </Field>
      {clash.length > 0 && (
        <p role="status" className="text-[13px] text-soft">
          Quelqu’un a modifié pendant votre saisie : {list.format(clash.map((k) => FIELDS[k]))}. Enregistrer remplacera son texte par le vôtre.
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" loading={loading}>{action}</Button>
      </div>
    </form>
  );
}
