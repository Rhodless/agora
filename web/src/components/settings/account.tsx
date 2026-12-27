'use client';

import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { Button, Field, Input } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { Dialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { type ApiError, api, isRefusal, signOut, useInstance, useMe, usePatchMe, useUsers } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { TAG_CLASS, TAG_COLORS } from '@/lib/labels';
import { type Instance, LOCALES, MIN_PASSWORD, type User } from '@/lib/types';
import { AvatarField } from './avatar';
import { AutoField, LoadError, LocaleMenu, PageHead, PasswordInput, SaveMark, SettingRow, useSave } from './parts';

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

function useMyField() {
  const patch = usePatchMe();
  const { state, run } = useSave();
  return { state, save: (v: Parameters<typeof patch.mutateAsync>[0]) => run(() => patch.mutateAsync(v)) };
}

function Account({ me, instance }: { me: User; instance: Instance }) {
  const t = useT('settings.account');
  const c = useT('common');
  const name = useMyField();
  const color = useMyField();
  const locale = useMyField();
  const [password, setPassword] = useState(false);
  // Apart from `me`, so that the words stay in place while the dialog closes on a password just chosen.
  const [first, setFirst] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { mode } = instance.signIn;

  const leave = async () => {
    setLeaving(true);
    if (!(await signOut())) setLeaving(false);
  };

  return (
    <>
      <SettingRow
        label={t('name')}
        hint={mode === 'email' ? t('nameHintTeam') : t('nameHintAlone')}
        mark={<SaveMark state={name.state} />}
      >
        <AutoField
          aria-label={t('name')}
          autoComplete="name"
          required
          maxLength={80}
          value={me.name}
          onSave={(v) => name.save({ name: v })}
          className="@lg:w-64"
        />
      </SettingRow>

      <SettingRow label={t('avatar')} hint={t('avatarHint')} mark={<SaveMark state={color.state} />}>
        <AvatarField me={me}>
          <div role="radiogroup" aria-label={t('avatarColor')} className="flex flex-wrap gap-1.5">
            {TAG_COLORS.map((k) => (
              <label key={k} title={t(`colors.${k}`)} className="relative cursor-pointer">
                <input
                  type="radio"
                  name="color"
                  aria-label={t(`colors.${k}`)}
                  checked={me.color === k}
                  onChange={() => void color.save({ color: k })}
                  className="peer sr-only"
                />
                <span
                  className={cn(
                    TAG_CLASS[k],
                    'block size-6 rounded-md shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-shadow duration-100 hover:shadow-[inset_0_0_0_1px_var(--color-faint)] peer-checked:shadow-[0_0_0_2px_var(--color-paper),0_0_0_4px_var(--color-blue)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-blue',
                  )}
                />
              </label>
            ))}
          </div>
        </AvatarField>
      </SettingRow>

      <SettingRow label={t('language')} hint={t('languageHint')} mark={<SaveMark state={locale.state} />}>
        <LocaleMenu
          label={t('language')}
          value={me.locale}
          inherit={t('languageInherit', { language: LOCALES[instance.locale] })}
          onChange={(l) => void locale.save({ locale: l })}
        />
      </SettingRow>

      {mode === 'email' && (
        <>
          <SettingRow label={t('email')} hint={t('emailHint')}>
            <p className="text-sm break-all">{me.email}</p>
          </SettingRow>

          <SettingRow
            label={t('role')}
            hint={me.owner ? t('roleHintOwner') : me.role === 'admin' ? t('roleHintAdmin') : t('roleHintMember')}
          >
            <p className="text-sm">{c(`role.${me.role}`)}</p>
          </SettingRow>

          <SettingRow label={t('password')} hint={me.hasPassword ? t('passwordHint') : t('passwordNoneHint')}>
            <Button
              onClick={() => {
                setFirst(!me.hasPassword);
                setPassword(true);
              }}
            >
              {me.hasPassword ? t('changePassword') : t('choosePassword')}
            </Button>
          </SettingRow>

          <SettingRow label={t('session')} hint={t('sessionHint')}>
            <Button loading={leaving} onClick={() => void leave()}>
              {t('signOut')}
            </Button>
          </SettingRow>

          <Dialog
            open={password}
            onOpenChange={setPassword}
            title={first ? t('choosePassword') : t('changePassword')}
            className="max-w-[400px]"
          >
            {/* Mounted with the dialog: nothing typed stays in memory once it is closed. */}
            <PasswordForm email={me.email ?? ''} first={first} onDone={() => setPassword(false)} />
          </Dialog>
        </>
      )}
    </>
  );
}

/** `first`: someone who joined with a code sent by email has no current password to give. */
function PasswordForm({ email, first, onDone }: { email: string; first: boolean; onDone: () => void }) {
  const t = useT('settings.account');
  const s = useT('settings');
  const c = useT('common');
  const form = useRef<HTMLFormElement>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [errors, setErrors] = useState<{ current?: string; next?: string }>({});
  // Not `usePatchMe`, which tells every error as a toast: a refused password is corrected in its field.
  const change = useMutation({
    mutationFn: () =>
      api('/me', { method: 'PATCH', body: { password: { current: first ? undefined : current, next } } }),
    onSuccess: () => {
      toast.ok(first ? t('passwordChosen') : t('passwordChanged'));
      onDone();
    },
    onError: (e: ApiError) => {
      if (!isRefusal(e)) return toast.error(e.message);
      const wrong = e.note.code === 'wrong_password' ? 'current' : 'next';
      setErrors({ [wrong]: e.message });
      form.current?.querySelector<HTMLInputElement>(`[name=${wrong}]`)?.select();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (next.length < MIN_PASSWORD) return setErrors({ next: s('passwordShort', { min: MIN_PASSWORD }) });
    if (!first && next === current) return setErrors({ next: t('passwordSame') });
    change.mutate();
  };

  return (
    <form ref={form} onSubmit={submit} className="space-y-4 pb-1">
      <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
      {!first && (
        <Field label={t('currentPassword')} error={errors.current}>
          <Input
            name="current"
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
      )}
      <Field label={t('newPassword')} hint={s('passwordRule', { min: MIN_PASSWORD })} error={errors.next}>
        <PasswordInput
          name="next"
          autoFocus={first}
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
        <Button type="submit" variant="primary" loading={change.isPending} disabled={(!first && !current) || !next}>
          {first ? t('choosePassword') : t('changePassword')}
        </Button>
      </div>
    </form>
  );
}

const AccountSkeleton = ({ rows }: { rows: number }) => (
  <div aria-busy>
    {['w-64 h-8', 'w-88 h-16', 'w-48 h-8', 'w-44', 'w-28', 'w-48 h-8', 'w-32 h-8'].slice(0, rows).map((c, i) => (
      <div
        key={i}
        className="flex flex-col gap-2 border-b border-line py-4 last:border-b-0 @lg:min-h-[75px] @lg:flex-row @lg:items-center @lg:justify-between"
      >
        <div className="space-y-2">
          <Skeleton className="w-24" />
          <Skeleton className="h-3.5 w-60" />
        </div>
        <Skeleton className={cn('max-w-full', c)} />
      </div>
    ))}
  </div>
);
