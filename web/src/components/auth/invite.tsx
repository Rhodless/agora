'use client';

import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useLocale } from 'use-intl';
import { Down } from '@/components/shell/states';
import { Button, Input } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { ApiError, api, useInstance, useMe } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { type Acceptance, type Invitation, MIN_PASSWORD } from '@/lib/types';
import { AuthColumn, AuthField, FIELD_TEXT, FormError, PasswordField, PasswordLevel, useAuthSend } from './parts';

export function Invite({ token }: { token: string }) {
  const t = useT('auth');
  const me = useMe();
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api<Invitation>(`/auth/invites/${token}`),
    staleTime: Infinity,
  });

  if (invite.data && !me.isPending) {
    // Name of the person whose session is about to be replaced.
    const connected = me.data && me.data.email !== invite.data.email ? me.data.name : undefined;
    return <JoinForm token={token} invite={invite.data} connected={connected} />;
  }
  if (invite.error) {
    const refused =
      invite.error instanceof ApiError &&
      invite.error.status >= 400 &&
      invite.error.status < 500 &&
      invite.error.status !== 429;
    if (!refused) return <Down retry={() => void invite.refetch()} />;
    return (
      <AuthColumn title={t('expiredTitle')} lead={t('expiredLead')}>
        <Link
          href={me.data ? '/' : '/sign-in'}
          className="flex min-h-10 items-center justify-center rounded-md px-4 py-2 text-center text-[15px] font-[550] shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover active:bg-active"
        >
          {me.data ? t('openAgora') : t('goToSignIn')}
        </Link>
      </AuthColumn>
    );
  }
  return <InviteSkeleton />;
}

/** Same shape as the form: title, sentence, three fields, button. */
function InviteSkeleton() {
  const t = useT('auth');
  return (
    <AuthColumn title={<Skeleton className="h-[27px] w-52" />} lead={<Skeleton className="h-[22px] w-full" />}>
      <div className="space-y-4" role="status" aria-label={t('loadingInvite')}>
        {['w-16', 'w-10', 'w-24'].map((w) => (
          <div key={w}>
            <Skeleton className={cn('mb-1.5 h-[17px]', w)} />
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
        <Skeleton className="h-10 w-full" />
      </div>
    </AuthColumn>
  );
}

function JoinForm({
  token,
  invite: { email, name, active: reset },
  connected,
}: {
  token: string;
  invite: Invitation;
  connected?: string;
}) {
  const t = useT('auth');
  const locale = useLocale();
  const workspace = useInstance().data?.name || 'Agora';
  const auth = useAuthSend();
  const nameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ name?: string; password?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (auth.pending) return;
    auth.clear();
    const fullName = reset ? name : nameRef.current!.value.trim();
    // Read from the DOM: a generated password can land there without going through React.
    const secret = passwordRef.current!.value;
    setPassword(secret);
    const next = {
      name: fullName ? undefined : t('nameMissing'),
      password: secret.length >= MIN_PASSWORD ? undefined : t('passwordShort', { min: MIN_PASSWORD }),
    };
    setErrors(next);
    if (next.name) return nameRef.current!.focus();
    if (next.password) return passwordRef.current!.focus();
    const sent = await auth.send(`/auth/invites/${token}`, {
      name: reset ? undefined : fullName,
      password: secret,
      locale,
    } satisfies Acceptance);
    if (!('error' in sent)) auth.leave('/');
  }

  return (
    <AuthColumn
      step="form"
      title={reset ? t('resetTitle') : t('welcome', { workspace })}
      lead={reset ? undefined : t('welcomeLead')}
      leaving={auth.leaving}
    >
      <form method="post" noValidate onSubmit={submit} className="space-y-4">
        {connected && (
          <p className="rounded-md bg-wash px-3 py-2 text-sm wrap-anywhere text-soft">
            {reset ? t('replacesReset', { name: connected }) : t('replacesCreate', { name: connected })}
          </p>
        )}
        <AuthField id="address" label={t('addressLabel')}>
          <Input
            big
            id="address"
            name="username"
            autoComplete="username"
            readOnly
            value={email ?? ''}
            className={cn(FIELD_TEXT, 'bg-wash text-soft')}
          />
        </AuthField>
        {!reset && (
          <AuthField id="name" label={t('nameLabel')} error={errors.name}>
            <Input
              big
              ref={nameRef}
              id="name"
              name="name"
              autoComplete="name"
              maxLength={80}
              autoFocus={!name}
              defaultValue={name}
              aria-invalid={!!errors.name || undefined}
              aria-describedby={errors.name ? 'name-error' : undefined}
              onChange={() => setErrors((x) => ({ ...x, name: undefined }))}
              className={FIELD_TEXT}
            />
          </AuthField>
        )}
        <PasswordField
          ref={passwordRef}
          id="password"
          label={reset ? t('newPasswordLabel') : t('passwordLabel')}
          autoComplete="new-password"
          autoFocus={reset || !!name}
          error={errors.password}
          describedBy="password-level"
          onChange={(e) => {
            setPassword(e.target.value);
            auth.clear();
            setErrors((x) => ({ ...x, password: undefined }));
          }}
        >
          <PasswordLevel id="password-level" password={password} hidden={!!errors.password} />
        </PasswordField>
        <FormError>{auth.error?.message}</FormError>
        <Button type="submit" variant="primary" size="lg" loading={auth.pending} className="w-full">
          {reset ? t('savePassword') : t('createAccount')}
        </Button>
      </form>
    </AuthColumn>
  );
}
