'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useLocale } from 'use-intl';
import { useState } from 'react';
import { Button, Textarea } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { keys, useAgents, useMe, usePatchSettings, useSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { LOCALES, type Settings, type Vendor } from '@/lib/types';
import { AutoField, LoadError, LocaleMenu, PageHead, ReadOnlyNote, Row, SaveMark, useSave } from './parts';

const CONTEXT_MAX = 8000;
/** Context changed but not saved: kept here to survive a change of page. */
let unsaved: string | null = null;

export function WorkspaceSettings() {
  const t = useT('settings.workspace');
  const me = useMe();
  const settings = useSettings();
  const admin = me.data?.role === 'admin';
  const error = settings.error ?? me.error;
  return (
    <>
      <PageHead title={t('title')}>{t('lead')}</PageHead>
      {me.data && !admin && <ReadOnlyNote />}
      {me.data && settings.data ? (
        <Workspace settings={settings.data} admin={admin} />
      ) : error ? (
        <LoadError error={error} retry={() => void Promise.all([settings.refetch(), me.refetch()])} busy={settings.isFetching || me.isFetching} />
      ) : (
        <WorkspaceSkeleton />
      )}
    </>
  );
}

function useSettingField(settings: Settings) {
  const qc = useQueryClient();
  const patch = usePatchSettings();
  const { state, run } = useSave();
  const save = async <K extends keyof Settings>(key: K, value: Settings[K]) => {
    const write = (v: Settings[K]) => qc.setQueryData<Settings>(keys.settings, (s) => s && { ...s, [key]: v });
    await qc.cancelQueries({ queryKey: keys.settings });
    return run(() => write(value), () => write(settings[key]), () => patch.mutateAsync({ [key]: value }));
  };
  return { state, save };
}

function Workspace({ settings, admin }: { settings: Settings; admin: boolean }) {
  const t = useT('settings.workspace');
  const name = useSettingField(settings);
  const locale = useSettingField(settings);
  return (
    <>
      <Row label={t('name')} hint={t('nameHint')} mark={<SaveMark state={name.state} />}>
        {admin ? (
          <AutoField aria-label={t('name')} autoComplete="off" required maxLength={60} value={settings.workspaceName} onSave={(v) => name.save('workspaceName', v)} className="@lg:w-64" />
        ) : (
          <p className="text-sm text-soft wrap-anywhere">{settings.workspaceName}</p>
        )}
      </Row>
      <Row label={t('language')} hint={t('languageHint')} mark={<SaveMark state={locale.state} />}>
        {admin ? (
          <LocaleMenu label={t('language')} value={settings.locale} onChange={(l) => void locale.save('locale', l)} />
        ) : (
          <p className="text-sm text-soft">{LOCALES[settings.locale]}</p>
        )}
      </Row>
      <ContextRow settings={settings} admin={admin} />
    </>
  );
}

function ContextRow({ settings, admin }: { settings: Settings; admin: boolean }) {
  const t = useT('settings.workspace');
  const c = useT('common');
  const patch = usePatchSettings();
  const { state, run } = useSave();
  const [draft, show] = useState(unsaved);
  const setDraft = (d: string | null) => show((unsaved = d));
  const text = draft ?? settings.context;
  const dirty = text !== settings.context;
  const tooLong = text.length > CONTEXT_MAX;

  // Not written ahead: if saving fails, the text must stay in the field.
  const save = () => run(() => {}, () => {}, async () => {
    await patch.mutateAsync({ context: text });
    if (unsaved === text) setDraft(null);
  });

  return (
    <Row
      stack
      label={t('context')}
      mark={<SaveMark state={state} />}
      hint={
        <>
          {t('contextHint')}
          <Recipients />
        </>
      }
    >
      {admin ? (
        <>
          <Textarea
            aria-label={t('context')}
            aria-invalid={tooLong || undefined}
            placeholder={t('contextPlaceholder')}
            value={text}
            onChange={(e) => setDraft(e.target.value === settings.context ? null : e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && dirty && !tooLong && !patch.isPending) void save();
            }}
            className="min-h-40 px-3 py-2.5"
          />
          <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
            <p className={cn('flex-1 text-[13px] tabular-nums', tooLong ? 'text-red' : 'text-soft')}>{t('contextCount', { count: text.length, max: CONTEXT_MAX })}</p>
            {dirty && <Button variant="ghost" disabled={patch.isPending} onClick={() => setDraft(null)}>{c('cancel')}</Button>}
            <Button variant="primary" disabled={!dirty || tooLong} loading={patch.isPending} onClick={() => void save()}>{c('save')}</Button>
          </div>
        </>
      ) : (
        <p className="text-sm whitespace-pre-wrap text-soft wrap-anywhere">{settings.context || t('contextEmpty')}</p>
      )}
    </Row>
  );
}

/** Names who receives the context: the vendors of the agents in use, not a fixed list. */
function Recipients() {
  const t = useT('settings.workspace');
  const c = useT('common');
  const locale = useLocale();
  const { data } = useAgents();
  const vendors = [...new Set((data ?? []).filter((a) => a.enabled && !a.deleted).map((a) => a.vendor))];
  const word = (v: Vendor) => (v === 'custom' ? t('customServer') : c(`vendor.${v}`));
  return (
    <span className="mt-1 block font-[550] text-ink">
      {vendors.length ? t('contextPrivacy', { vendors: new Intl.ListFormat(locale).format(vendors.map(word)) }) : t('contextPrivacyNobody')}
    </span>
  );
}

const WorkspaceSkeleton = () => (
  <div aria-busy>
    {['h-8 w-64', 'h-8 w-28'].map((c) => (
      <div key={c} className="flex flex-col gap-2 border-b border-line py-4 @lg:min-h-[75px] @lg:flex-row @lg:items-center @lg:justify-between">
        <div className="space-y-2">
          <Skeleton className="w-36" />
          <Skeleton className="h-3.5 w-72 max-w-full" />
        </div>
        <Skeleton className={cn('max-w-full', c)} />
      </div>
    ))}
    <div className="space-y-2 py-4">
      <Skeleton className="w-36" />
      {[0, 1].map((i) => <Skeleton key={i} className="h-3.5 w-80 max-w-full" />)}
      <Skeleton className="h-40 w-full" />
      <div className="flex h-8 items-center justify-between">
        <Skeleton className="w-40" />
        <Skeleton className="h-8 w-24" />
      </div>
    </div>
  </div>
);
