'use client';

import { useState } from 'react';
import { useFormatter } from 'use-intl';
import { Button, Field, Input, Textarea } from '@/components/ui/controls';
import { useT } from '@/lib/i18n';
import { isComposing } from '@/lib/platform';
import type { Solution, SolutionPatch } from '@/lib/types';
import { changes, clashes, type FieldKey, type SolutionDraft, valuesOf } from './edits';

/** Adds or edits a solution, at its place in the page. `current`: the solution as it is now. */
export function SolutionForm({
  draft,
  current,
  action,
  loading,
  autoFocus,
  onChange,
  onSubmit,
  onCancel,
}: {
  draft: SolutionDraft;
  current?: Solution;
  action: string;
  loading: boolean;
  autoFocus: boolean;
  onChange: (d: SolutionDraft) => void;
  onSubmit: (v: SolutionPatch) => void;
  onCancel: () => void;
}) {
  const t = useT('problem');
  const c = useT('common');
  const format = useFormatter();
  const { start, v } = draft;
  const [error, setError] = useState<string | null>(null);
  const bind = (key: FieldKey) => ({
    value: v[key],
    onChange: (e: { target: { value: string } }) => (
      onChange({ start, v: { ...v, [key]: e.target.value } }), setError(null)
    ),
  });
  const clash = current && !loading ? clashes(draft, valuesOf(current)) : [];

  return (
    <form
      noValidate
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (loading) return;
        if (!v.title.trim()) return setError(t('form.needTitle'));
        onSubmit(changes(draft));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.requestSubmit();
        // Escape never throws a text away.
        if (e.key !== 'Escape' || isComposing(e)) return;
        e.preventDefault();
        if (JSON.stringify(v) === JSON.stringify(start)) onCancel();
      }}
    >
      <Field label={t('fields.title')} error={error}>
        <Input
          autoFocus={autoFocus}
          big
          maxLength={300}
          aria-invalid={!!error || undefined}
          placeholder={t('form.title')}
          {...bind('title')}
        />
      </Field>
      <Field label={t('fields.summary')}>
        <Textarea placeholder={t('form.summary')} {...bind('summary')} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('fields.pros')} hint={t('form.onePerLine')}>
          <Textarea {...bind('pros')} />
        </Field>
        <Field label={t('fields.cons')} hint={t('form.onePerLine')}>
          <Textarea {...bind('cons')} />
        </Field>
      </div>
      <Field label={t('fields.compromise')}>
        <Textarea placeholder={t('form.compromise')} {...bind('compromise')} />
      </Field>
      {clash.length > 0 && (
        <p role="status" className="text-[13px] text-soft">
          {t('form.clash', { fields: format.list(clash.map((k) => t(`fields.${k}`))) })}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {c('cancel')}
        </Button>
        <Button type="submit" variant="primary" loading={loading}>
          {action}
        </Button>
      </div>
    </form>
  );
}
