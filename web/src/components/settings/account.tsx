'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/controls';
import { ActorAvatar, Skeleton } from '@/components/ui/display';
import { Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { type ApiError, api, keys, signOut, useInstance, useMe, usePatchMe, useUsers } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { TAG_CLASS, TAG_COLORS } from '@/lib/labels';
import { type Instance, LOCALES, MIN_PASSWORD, type User } from '@/lib/types';
import { AutoField, LoadError, LocaleMenu, PageHead, PasswordInput, Row, SaveMark, useSave } from './parts';

export function AccountSettings() {
  const t = useT('settings.account');
  const me = useMe();
  const users = useUsers();
  const instance = useInstance();
  const team = instance.data?.signIn.mode === 'email';
  return (
    <>
      <PageHead title={t('title')}>{team ? t('leadTeam') : t('leadAlone')}</PageHead>
      {me.data && instance.data && !users.isPending ? (
        <Account me={me.data} instance={instance.data} />
      ) : me.error ? (
        <LoadError error={me.error} retry={() => void me.refetch()} busy={me.isFetching} />
      ) : (
        <AccountSkeleton rows={team ? 7 : 3} />
      )}
    </>
  );
}

type Mine = Partial<Pick<User, 'name' | 'color' | 'locale'>>;

function useMyField(me: User) {
  const qc = useQueryClient();
  const patch = usePatchMe();
  const { state, run } = useSave();
  const save = (v: Mine) => {
    // The avatar reads the directory, the rest reads `me`: both change together.
    const write = (p: Mine) => {
      qc.setQueryData<User>(keys.me, (u) => u && { ...u, ...p });
      qc.setQueryData<User[]>(keys.users, (l) => l?.map((u) => (u.id === me.id ? { ...u, ...p } : u)));
    };
    const before = Object.fromEntries(Object.keys(v).map((k) => [k, me[k as keyof Mine]])) as Mine;
    return run(() => write(v), () => write(before), () => patch.mutateAsync(v));
  };
  return { state, save };
}

function Account({ me, instance }: { me: User; instance: Instance }) {
  const t = useT('settings.account');
  const c = useT('common');
  const name = useMyField(me);
  const color = useMyField(me);
  const locale = useMyField(me);
  const [password, setPassword] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { mode, emailCodes } = instance.signIn;

  const leave = async () => {
    setLeaving(true);
    if (!(await signOut())) setLeaving(false);
  };

  return (
    <>
      <Row label={t('name')} hint={mode === 'email' ? t('nameHintTeam') : t('nameHintAlone')} mark={<SaveMark state={name.state} />}>
        <AutoField aria-label={t('name')} autoComplete="name" required maxLength={80} value={me.name} onSave={(v) => name.save({ name: v })} className="@lg:w-64" />
      </Row>

      <Row label={t('avatar')} hint={t('avatarHint')} mark={<SaveMark state={color.state} />}>
        <div className="flex items-center gap-4">
          <ActorAvatar kind="user" id={me.id} size={40} className="transition-colors duration-150" />
          <div role="radiogroup" aria-label={t('avatarColor')} className="flex flex-wrap gap-1.5">
            {TAG_COLORS.map((k) => (
              <label key={k} title={t(`colors.${k}`)} className="relative cursor-pointer">
                <input type="radio" name="color" aria-label={t(`colors.${k}`)} checked={me.color === k} onChange={() => void color.save({ color: k })} className="peer sr-only" />
                <span
                  className={cn(
                    TAG_CLASS[k],
                    'block size-6 rounded-md shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-shadow duration-100 hover:shadow-[inset_0_0_0_1px_var(--color-faint)] peer-checked:shadow-[0_0_0_2px_var(--color-paper),0_0_0_4px_var(--color-blue)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-blue',
                  )}
                />
              </label>
            ))}
          </div>
        </div>
      </Row>

      <Row label={t('language')} hint={t('languageHint')} mark={<SaveMark state={locale.state} />}>
        <LocaleMenu label={t('language')} value={me.locale} inherit={t('languageInherit', { language: LOCALES[instance.locale] })} onChange={(l) => void locale.save({ locale: l })} />
      </Row>

      {mode === 'email' && (
        <>
          <Row label={t('email')} hint={t('emailHint')}>
            <p className="text-sm break-all">{me.email}</p>
          </Row>

          <Row label={t('role')} hint={me.owner ? t('roleHintOwner') : me.role === 'admin' ? t('roleHintAdmin') : t('roleHintMember')}>
            <p className="text-sm">{c(`role.${me.role}`)}</p>
          </Row>

          <Row label={t('password')} hint={t('passwordHint')}>
            <Button onClick={() => setPassword(true)}>{t('changePassword')}</Button>
          </Row>

          <Row label={t('session')} hint={t('sessionHint')}>
            <Button loading={leaving} onClick={() => void leave()}>{t('signOut')}</Button>
          </Row>

          <Dialog open={password} onOpenChange={setPassword} title={t('changePassword')} className="max-w-[400px]">
            {/* Mounted with the dialog: nothing typed stays in memory once it is closed. */}
            <PasswordForm email={me.email ?? ''} codes={emailCodes} onDone={() => setPassword(false)} />
          </Dialog>
        </>
      )}
    </>
  );
}

function PasswordForm({ email, codes, onDone }: { email: string; codes: boolean; onDone: () => void }) {
  const t = useT('settings.account');
  const s = useT('settings');
  const c = useT('common');
  const currentRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  // Not `usePatchMe`, which tells every error as a toast: a refused password is corrected in its field.
  const change = useMutation({
    mutationFn: () => api('/me', { method: 'PATCH', body: { password: { current, next } } }),
    onSuccess: () => {
      toast.ok(t('passwordChanged'));
      onDone();
    },
    onError: (e: ApiError) => {
      if (e.status !== 400) return toast.error(e.message);
      setErrors({ current: e.message });
      currentRef.current?.focus();
      currentRef.current?.select();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (next.length < MIN_PASSWORD) return setErrors({ next: s('passwordShort', { min: MIN_PASSWORD }) });
    if (next === current) return setErrors({ next: t('passwordSame') });
    change.mutate();
  };

  return (
    <form onSubmit={submit} className="space-y-4 pb-1">
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      <Field label={t('currentPassword')} hint={codes && t('currentPasswordNone')} error={errors.current}>
        <Input
          ref={currentRef}
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          aria-invalid={!!errors.current || undefined}
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value);
            setErrors({});
          }}
        />
      </Field>
      <Field label={t('newPassword')} hint={s('passwordRule', { min: MIN_PASSWORD })} error={errors.next}>
        <PasswordInput
          autoComplete="new-password"
          required
          aria-invalid={!!errors.next || undefined}
          value={next}
          onChange={(e) => {
            setNext(e.target.value);
            setErrors({});
          }}
        />
      </Field>
      <div className="flex justify-end gap-2 pt-1">
        <Button onClick={onDone}>{c('cancel')}</Button>
        <Button type="submit" variant="primary" loading={change.isPending} disabled={!current || !next}>{t('changePassword')}</Button>
      </div>
    </form>
  );
}

const AccountSkeleton = ({ rows }: { rows: number }) => (
  <div aria-busy>
    {['w-64 h-8', 'w-72 h-10', 'w-48 h-8', 'w-44', 'w-28', 'w-48 h-8', 'w-32 h-8'].slice(0, rows).map((c, i) => (
      <div key={i} className="flex flex-col gap-2 border-b border-line py-4 last:border-b-0 @lg:min-h-[75px] @lg:flex-row @lg:items-center @lg:justify-between">
        <div className="space-y-2">
          <Skeleton className="w-24" />
          <Skeleton className="h-3.5 w-60" />
        </div>
        <Skeleton className={cn('max-w-full', c)} />
      </div>
    ))}
  </div>
);
