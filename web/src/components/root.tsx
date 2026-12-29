'use client';

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import { isRefusal, isSignedOut, rereadMe, useMe, usePatchSettings, useSettings } from '@/lib/client/api';
import { useFocusKept } from '@/lib/client/focus';
import { Live } from '@/lib/client/live';
import { Words } from '@/lib/i18n';
import { usePath } from '@/lib/router';
import { Ask } from './ask/ask';
import { First, Join, SignIn } from './auth';
import { QuestionPage } from './question';
import { Settings } from './settings/settings';
import { Shell } from './shell';
import { Boundary, Down, NotFound } from './states';
import { TooltipProvider } from './ui/overlay';
import { Toaster } from './ui/toast';

/** The curve of every movement. Same as `--ease-out` in globals.css, which CSS transitions use by themselves. */
const EASE = [0.22, 0.8, 0.24, 1] as const;

const createClient = () => {
  // The session is over: once that is read, the sign-in page takes the place of the app.
  const onError = (e: Error) => isSignedOut(e) && rereadMe(client);
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      // Live events say what has changed (lib/client/live.tsx): age says nothing. `always`: the server is on this
      // computer, there with or without internet.
      queries: {
        staleTime: Number.POSITIVE_INFINITY,
        networkMode: 'always',
        retry: (n, e) => n < 2 && !isRefusal(e),
      },
      mutations: { networkMode: 'always' },
    },
  });
  return client;
};

export function Root() {
  const [client] = useState(createClient);
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user" transition={{ duration: 0.24, ease: EASE }}>
        <TooltipProvider delayDuration={400}>
          <App />
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}

const browserLocale = () => (navigator.language.startsWith('fr') ? 'fr' : 'en');

function App() {
  const path = usePath();
  useFocusKept();
  const me = useMe();
  const { accounts, empty, person } = me.data ?? {};
  const inside = accounts === false || !!person;
  const read = useSettings(inside);
  const settings = read.data;
  // To say why, when the sign-in page takes the place of what someone was doing.
  const [known, setKnown] = useState(false);
  if (person && !known) setKnown(true);
  const { mutate } = usePatchSettings();
  // Nobody has chosen a language yet: it is the browser's, and the models and the exported file follow it.
  const unset = settings?.locale === null;
  useEffect(() => void (unset && mutate({ locale: browserLocale() })), [unset, mutate]);
  // Neither the app nor the sign-in page shows before it is known which one it is.
  const { data, error, errorUpdateCount, refetch } = inside ? read : me;
  if (!path || (!data && !errorUpdateCount)) return null;
  const token = accounts && path.match(/^\/join\/([^/]+)$/)?.[1];
  return (
    <Words locale={settings?.locale ?? browserLocale()}>
      {!data ? (
        <Down text={isRefusal(error) ? error.message : undefined} retry={() => void refetch()} />
      ) : token ? (
        <Join key={token} token={token} />
      ) : inside ? (
        <Live>
          <Shell>
            <Boundary key={path}>
              <Screen path={path} />
            </Boundary>
          </Shell>
        </Live>
      ) : empty ? (
        <First />
      ) : (
        <SignIn ended={known} />
      )}
      <Toaster />
    </Words>
  );
}

function Screen({ path }: { path: string }) {
  if (path === '/') return <Ask />;
  if (path === '/settings') return <Settings part="models" />;
  if (path === '/settings/people') return <Settings part="people" />;
  if (path === '/settings/account') return <Settings part="account" />;
  const number = path.match(/^\/q\/(\d+)$/)?.[1];
  return number ? <QuestionPage number={Number(number)} /> : <NotFound />;
}
