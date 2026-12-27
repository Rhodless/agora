'use client';

import { type ComponentType, lazy, Suspense, useEffect } from 'react';
import { ApiError, useInstance, useMe } from '@/lib/client/api';
import { guessLocale, setLocale } from '@/lib/i18n';
import { navigate, usePath, useSearch } from '@/lib/router';
import { Providers } from './providers';
import { Down, NotFound } from './shell/states';

const view = <P extends object>(load: () => Promise<ComponentType<P>>) => lazy(async () => ({ default: await load() }));

const Setup = view(() => import('./setup/setup').then((m) => m.Setup));
const SignIn = view(() => import('./auth/sign-in').then((m) => m.SignIn));
const Invite = view(() => import('./auth/invite').then((m) => m.Invite));
const Frame = view(() => import('./shell/frame').then((m) => m.Frame));
const Problems = view(() => import('./problems/problems').then((m) => m.Problems));
const Problem = view(() => import('./problem/view').then((m) => m.ProblemView));
const Inbox = view(() => import('./inbox/inbox').then((m) => m.Inbox));
const Settings = view(() => import('./settings/settings').then((m) => m.Settings));

export const Root = () => (
  <Providers>
    <Suspense>
      <Gate />
    </Suspense>
  </Providers>
);

/** Address to come back to after signing in: only ever a path of this app. */
export const safeReturn = (to: string | null) => (to && /^\/(?![/\\])/.test(to) && !/^\/(sign-in|invite|setup)\b/.test(to) ? to : '/');

function Gate() {
  const path = usePath();
  const back = useSearch().get('return');
  const instance = useInstance();
  const { setup, signIn } = instance.data ?? {};
  const invite = path?.match(/^\/invite\/([\w-]+)$/)?.[1];
  // Nobody to ask about before the owner exists; without sign-in, the server answers with the owner.
  const me = useMe({ enabled: !!setup && setup !== 'owner' });
  const signedOut = me.error instanceof ApiError && me.error.status === 401;

  const locale = me.data ? (me.data.locale ?? instance.data?.locale) : undefined;
  useEffect(() => void setLocale(locale ?? guessLocale()), [locale]);

  const to =
    !path || !setup || invite ? null
    : setup === 'owner' || (setup === 'configure' && me.data?.role === 'admin') ? '/setup'
    : signedOut ? '/sign-in'
    : me.data && (path === '/setup' || path === '/sign-in') ? safeReturn(back)
    : null;
  const here = to === path;
  useEffect(() => {
    if (!to || here) return;
    navigate(to === '/sign-in' && path !== '/' ? `/sign-in?return=${encodeURIComponent(path + location.search)}` : to, { replace: true });
  }, [to, here, path]);

  if (instance.isError && !instance.data) return <Down retry={() => void instance.refetch()} />;
  if (!path || !instance.data || (to && !here)) return null;
  if (invite) return <Invite token={invite} />;
  if (path === '/setup') return <Setup />;
  if (path === '/sign-in') return signIn && <SignIn signIn={signIn} to={safeReturn(back)} />;
  if (!me.data) return me.isError ? <Down retry={() => void me.refetch()} /> : null;
  return (
    <Frame>
      <Suspense>
        <Page path={path} />
      </Suspense>
    </Frame>
  );
}

function Page({ path }: { path: string }) {
  const problem = path.match(/^\/p\/([\w-]+)$/)?.[1];
  if (path === '/') return <Problems />;
  // The key starts each problem afresh: editor, drafts, forms.
  if (problem) return <Problem key={problem} id={problem} />;
  if (path === '/inbox') return <Inbox />;
  if (/^\/settings(\/|$)/.test(path)) return <Settings section={path.split('/')[2] ?? 'account'} />;
  return <NotFound />;
}
