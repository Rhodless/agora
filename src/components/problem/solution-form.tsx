'use client';

import { useState } from 'react';
import { Button, Field, Input, Textarea } from '@/components/ui/controls';
import type { SolutionInput } from '@/lib/client/api';
import type { Solution } from '@/lib/types';

const toLines = (text: string) => text.split('\n').map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean);

/** Ajout et modification d'une solution, à sa place dans la page. */
export function SolutionForm({ initial, action, loading, onSubmit, onCancel }: { initial?: Solution; action: string; loading: boolean; onSubmit: (v: SolutionInput) => void; onCancel: () => void }) {
  const start = {
    title: initial?.title ?? '',
    summary: initial?.summary ?? '',
    pros: initial?.pros.join('\n') ?? '',
    cons: initial?.cons.join('\n') ?? '',
    compromise: initial?.compromise ?? '',
  };
  const [v, setV] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const bind = (key: keyof typeof start) => ({
    value: v[key],
    onChange: (e: { target: { value: string } }) => (setV({ ...v, [key]: e.target.value }), setError(null)),
  });

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (loading) return;
        if (!v.title.trim()) return setError('Donnez un titre à la solution.');
        onSubmit({ title: v.title.trim(), summary: v.summary.trim(), pros: toLines(v.pros), cons: toLines(v.cons), compromise: v.compromise.trim() });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.requestSubmit();
        // Échap ne jette jamais une saisie.
        if (e.key !== 'Escape') return;
        e.preventDefault();
        if (JSON.stringify(v) === JSON.stringify(start)) onCancel();
      }}
    >
      <Field label="Titre" error={error}>
        <Input autoFocus big maxLength={300} aria-invalid={!!error || undefined} placeholder="Ce que vous proposez de faire" {...bind('title')} />
      </Field>
      <Field label="Résumé">
        <Textarea placeholder="Comment cela marche, combien cela coûte, en combien de temps. Markdown accepté." {...bind('summary')} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Pour" hint="Un argument par ligne.">
          <Textarea {...bind('pros')} />
        </Field>
        <Field label="Contre" hint="Un argument par ligne.">
          <Textarea {...bind('cons')} />
        </Field>
      </div>
      <Field label="Compromis">
        <Textarea placeholder="Ce sur quoi on cède pour que la solution passe" {...bind('compromise')} />
      </Field>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Annuler</Button>
        <Button type="submit" variant="primary" loading={loading}>{action}</Button>
      </div>
    </form>
  );
}
