'use client';

import { type ComponentProps, type FormEvent, type ReactNode, useEffect, useRef } from 'react';
import { ApiError, isRefusal, useEnter, useJoin, useLink, useMe } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { Link } from '@/lib/router';
import { type LinkInfo, MIN_PASSWORD } from '@/lib/types';
import { Command } from './settings/command';
import { Down } from './states';
import { Button, button, Field, Input, PasswordInput } from './ui/controls';
import { Skeleton } from './ui/display';

// What shows before the app, where people sign in: the address does not change, so that it is found again afterwards.

/** Near the top rather than centered: a line that appears does not move the rest. */
function Column({ title, text, children }: { title: string; text?: ReactNode; children: ReactNode }) {
  useEffect(() => void (document.title = `${title} - Agora`), [title]);
  return (
    <main
      tabIndex={-1}
      className="mx-auto w-full max-w-[400px] animate-fade px-5 pt-[12vh] pb-12 outline-none sm:pt-[18vh]"
    >
      <img src="/logo.svg" alt="" className="mb-5 size-8" />
      <h1 className="title text-balance">{title}</h1>
      {text && <p className="mt-1.5 text-[15px] text-pretty wrap-anywhere text-soft">{text}</p>}
      <div className="mt-6">{children}</div>
    </main>
  );
}

const TALL = 'h-10 text-[15px]';

/** Its first field is ready to type in, except on a phone: the keyboard would cover the page. */
function Form({
  error,
  explained,
  action,
  loading,
  onSend,
  children,
}: {
  error: Error | null;
  /** The field that is wrong already says it. */
  explained: boolean;
  action: string;
  loading: boolean;
  /** What was typed, by name. */
  onSend: (typed: Record<string, string>) => void;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (matchMedia('(hover: hover)').matches) form.current?.querySelector<HTMLElement>('input:not([hidden])')?.focus();
  }, []);
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLInputElement>('[aria-invalid]')?.select();
  }, [error]);
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (loading) return;
    // Read from the page: a password manager can fill a field without React hearing of it.
    const typed = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const empty = Object.keys(typed).find((name) => !typed[name]?.trim());
    if (empty) form.current?.querySelector<HTMLElement>(`[name=${empty}]`)?.focus();
    else onSend(typed);
  };
  return (
    <form ref={form} noValidate onSubmit={send} className="space-y-4">
      {children}
      {error && !explained && (
        <p role="alert" className="text-red">
          {error.message}
        </p>
      )}
      <Button type="submit" variant="primary" loading={loading} className={cn(TALL, 'w-full')}>
        {action}
      </Button>
    </form>
  );
}

const Email = (p: ComponentProps<'input'>) => (
  <Input
    type="email"
    name="email"
    autoComplete="username"
    autoCapitalize="none"
    spellCheck={false}
    className={TALL}
    {...p}
  />
);

/** `ended`: somebody was signed in on this page a moment ago. */
export function SignIn({ ended }: { ended: boolean }) {
  const t = useT('auth');
  const enter = useEnter();
  const { error } = enter;
  const wrong = error instanceof ApiError && error.note.code === 'wrong_credentials';
  const change = () => error && enter.reset();
  return (
    <Column title={t('signInTitle')} text={ended && t('ended')}>
      <Form
        error={error}
        explained={wrong}
        action={t('signIn')}
        loading={enter.isPending}
        onSend={({ email = '', password = '' }) => enter.mutate({ email, password })}
      >
        <Field label={t('email')}>{(control) => <Email {...control} onChange={change} />}</Field>
        <Field label={t('password')} error={wrong ? error.message : null}>
          {(control) => (
            <PasswordInput
              {...control}
              name="password"
              autoComplete="current-password"
              onChange={change}
              className={TALL}
            />
          )}
        </Field>
      </Form>
      <p className="mt-4 text-[13px] text-soft">{t('forgotten')}</p>
    </Column>
  );
}

/** Nobody has an account: the first one comes from a link that only the server shows. */
export function First() {
  const t = useT('auth');
  return (
    <Column title={t('firstTitle')} text={t('firstText')}>
      <Commands />
    </Column>
  );
}

function Commands() {
  const t = useT('auth');
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1 text-[13px] font-[550]">{t('withDocker')}</p>
        <Command text="docker compose logs agora" />
      </div>
      <div>
        <p className="mb-1 text-[13px] font-[550]">{t('newLink')}</p>
        <Command text="agora link" />
      </div>
    </div>
  );
}

/** `/join/…`: a link that creates an account, or changes a password. */
export function Join({ token }: { token: string }) {
  const t = useT('auth');
  const { data: me } = useMe();
  const { data: link, error, refetch } = useLink(token);
  if (link) return <JoinForm token={token} person={link.person} />;
  if (!error) return <Loading />;
  if (!isRefusal(error) || error.status === 429) return <Down text={error.message} retry={() => void refetch()} />;
  return (
    <Column title={t('deadTitle')} text={t(me?.empty ? 'deadFirst' : 'deadText')}>
      {me?.empty ? (
        <Commands />
      ) : (
        <Link href="/" className={button('secondary', cn(TALL, 'w-full'))}>
          {t(me?.person ? 'openAgora' : 'goToSignIn')}
        </Link>
      )}
    </Column>
  );
}

function JoinForm({ token, person }: { token: string } & LinkInfo) {
  const t = useT('auth');
  const { data: me } = useMe();
  const join = useJoin(token);
  const code = join.error instanceof ApiError ? join.error.note.code : '';
  /** The codes of the server begin with the name of the field. */
  const field = ['name', 'email', 'password'].find((f) => code.startsWith(`${f}_`));
  const wrong = (name: string) => (field === name ? join.error?.message : null);
  const change = () => join.error && join.reset();
  const other = me?.person && me.person.id !== person?.id ? me.person.name : null;
  return (
    <Column
      title={t(person ? 'newPasswordTitle' : 'joinTitle')}
      text={person ? t('newPasswordText', { email: person.email }) : t(me?.empty ? 'joinFirst' : 'joinText')}
    >
      {other && (
        <p className="mb-4 rounded-md bg-wash px-3 py-2 wrap-anywhere text-soft">{t('other', { name: other })}</p>
      )}
      <Form
        error={join.error}
        explained={!!field}
        action={t(person ? 'savePassword' : 'createAccount')}
        loading={join.isPending}
        onSend={({ name, email, password = '' }) => join.mutate(person ? { password } : { name, email, password })}
      >
        {person ? (
          // For the password manager, which otherwise would not know whose password it is.
          <input type="email" autoComplete="username" value={person.email} readOnly hidden />
        ) : (
          <>
            <Field label={t('name')} error={wrong('name')}>
              {(control) => <Input {...control} name="name" autoComplete="name" onChange={change} className={TALL} />}
            </Field>
            <Field label={t('email')} error={wrong('email')}>
              {(control) => <Email {...control} onChange={change} />}
            </Field>
          </>
        )}
        <Field
          label={t('password')}
          error={wrong('password')}
          hint={!wrong('password') && t('atLeast', { min: MIN_PASSWORD })}
        >
          {(control) => (
            <PasswordInput
              {...control}
              name="password"
              autoComplete="new-password"
              onChange={change}
              className={TALL}
            />
          )}
        </Field>
      </Form>
    </Column>
  );
}

const Loading = () => (
  <main aria-busy className="mx-auto w-full max-w-[400px] animate-late px-5 pt-[12vh] sm:pt-[18vh]">
    <img src="/logo.svg" alt="" className="mb-5 size-8" />
    <Skeleton className="h-8 w-60" />
    {[1, 2, 3].map((i) => (
      <Skeleton key={i} className="mt-6 h-10" />
    ))}
  </main>
);
