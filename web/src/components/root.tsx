'use client';

import { useQueryClient } from '@tanstack/react-query';
import { type ComponentType, Suspense, use, useEffect, useState } from 'react';
import { useLocale } from 'use-intl';
import { ApiError, api, isRefusal, keys, useInstance, useMe } from '@/lib/client/api';
import { setLocale } from '@/lib/i18n';
import { navigate, usePath, useSearchParams } from '@/lib/router';
import { local } from '@/lib/storage';
import { safeReturn } from './auth/rules';
import { Providers } from './providers';
import { Boundary, Down, NotFound } from './shell/states';

/**
 * A part of the app in its own files. Once `preload` is done it draws at once: `lazy` would leave the screen empty for
 * a frame.
 */
function view<P extends object>(load: () => Promise<ComponentType<P>>) {
  let Ready: ComponentType<P> | undefined;
  let coming: Promise<void> | undefined;
  // A failure stays: `use` must meet the same refused promise again to hand it to the Boundary, which offers a reload.
  const fetch = () => (coming ??= load().then((c) => void (Ready = c)));
  // biome-ignore lint/correctness/noComponentHookFactories: called once per part, at the top of this file.
  function View(props: P) {
    if (!Ready) use(fetch());
    const Drawn = Ready!;
    return <Drawn {...props} />;
  }
  // Nobody was looking: the view tries once more when it opens.
  return Object.assign(View, { preload: () => void fetch().catch(() => (coming = undefined)) });
}

const Setup = view(() => import('./setup/setup').then((m) => m.Setup));
const SignIn = view(() => import('./auth/sign-in').then((m) => m.SignIn));
const Invite = view(() => import('./auth/invite').then((m) => m.Invite));
const Frame = view(() => import('./shell/frame').then((m) => m.Frame));
const Problems = view(() => import('./problems/problems').then((m) => m.Problems));
const Problem = view(() => import('./problem/view').then((m) => m.ProblemView));
const Inbox = view(() => import('./inbox/inbox').then((m) => m.Inbox));
const Settings = view(() => import('./settings/settings').then((m) => m.Settings));

const isDoor = (path: string) => /^\/(sign-in|invite|setup)(\/|\?|$)/.test(path);
const isSettings = (path: string) => /^\/settings(\/|$)/.test(path);

// The files of the view being opened come along with the first answers of the server, not after them.
if (typeof window !== 'undefined') {
  const path = location.pathname;
  if (path.startsWith('/invite/')) Invite.preload();
  else if (path === '/setup') Setup.preload();
  else if (path === '/sign-in') SignIn.preload();
  else {
    Frame.preload();
    (path.startsWith('/p/') ? Problem : path === '/inbox' ? Inbox : isSettings(path) ? Settings : Problems).preload();
  }
}

export const Root = () => (
  <Providers>
    <Boundary at={null}>
      <Suspense>
        <Gate />
      </Suspense>
    </Boundary>
  </Providers>
);

/** Where to go after signing in: a page of the app, never one of the doors. */
const afterSignIn = (to: string | null) => {
  const back = safeReturn(to);
  return isDoor(back) ? '/' : back;
};

function Gate() {
  const qc = useQueryClient();
  const path = usePath();
  const back = afterSignIn(useSearchParams().get('return'));
  const instance = useInstance();
  const { setup, signIn } = instance.data ?? {};
  const invite = path?.match(/^\/invite\/([\w-]+)$/)?.[1];
  // Someone was signed in here before: the frame and its reads start now, not after the first answer.
  const [known] = useState(() => local.read('shell', null) !== null);
  const early = known && !!path && !isDoor(path);
  // Nobody to ask about before the owner exists; without sign-in, the server answers with the owner.
  const me = useMe({ enabled: setup ? setup !== 'owner' : early });
  const signedOut = me.error instanceof ApiError && me.error.status === 401;

  const locale = me.data ? (me.data.locale ?? instance.data?.locale) : undefined;
  useEffect(() => void (locale && setLocale(locale)), [locale]);
  // This browser may have guessed another language than the one of the account: the first page waits for the right
  // words.
  const shown = useLocale();
  const [worded, setWorded] = useState(false);
  if (!worded && locale && locale === shown) setWorded(true);

  const to =
    !path || !setup || invite
      ? null
      : setup === 'owner' || (setup === 'configure' && me.data?.role === 'admin')
        ? '/setup'
        : signedOut
          ? '/sign-in'
          : me.data && (path === '/setup' || path === '/sign-in')
            ? back
            : null;
  const here = to === path;
  useEffect(() => {
    if (!to || here) return;
    navigate(to === '/sign-in' && path !== '/' ? `/sign-in?return=${encodeURIComponent(path + location.search)}` : to, {
      replace: true,
    });
  }, [to, here, path]);

  // The next person to sign in on this tab must not see the lists of the previous one.
  const left = signedOut && path === '/sign-in';
  useEffect(() => {
    if (left) qc.removeQueries({ predicate: ({ queryKey: [k] }) => k !== keys.instance[0] && k !== keys.me[0] });
  }, [left, qc]);

  // Both reads try again on their own. Asked by hand, the server must answer before the screen changes.
  const lost = instance.data
    ? !me.data && !!me.failureReason && !isRefusal(me.failureReason)
    : !!instance.failureReason;
  if (lost && path)
    return <Down retry={() => api('/instance').then(() => void (instance.data ? me : instance).refetch())} />;
  if (!path || (!instance.data && !early) || (to && !here)) return null;
  if (invite) return <Invite token={invite} />;
  if (path === '/setup' || path === '/sign-in') {
    // Someone already signed in goes straight to the app: wait for the first answer before showing a door.
    if (setup !== 'owner' && me.isPending && !me.errorUpdateCount) return null;
    return path === '/setup' ? <Setup /> : signIn && <SignIn signIn={signIn} to={back} />;
  }
  return (
    <Frame ready={!!instance.data && worded}>
      <Suspense>
        <Screen path={path} />
      </Suspense>
    </Frame>
  );
}

function Screen({ path }: { path: string }) {
  // The likely next views, once this one is drawn.
  useEffect(() => {
    const t = setTimeout(() => [Problems, Problem, Inbox, Settings].forEach((v) => v.preload()), 300);
    return () => clearTimeout(t);
  }, []);
  const problem = path.match(/^\/p\/([\w-]+)$/)?.[1];
  if (path === '/') return <Problems />;
  // The key starts each problem afresh: editor, drafts, forms.
  if (problem) return <Problem key={problem} id={problem} />;
  if (path === '/inbox') return <Inbox />;
  if (isSettings(path)) return <Settings section={path.split('/')[2] ?? 'account'} />;
  return <NotFound />;
}
