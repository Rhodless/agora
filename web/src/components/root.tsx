'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { useEffect, useState } from 'react';
import { isRefusal, usePatchSettings, useSettings } from '@/lib/client/api';
import { useFocusKept } from '@/lib/client/focus';
import { Live } from '@/lib/client/live';
import { Words } from '@/lib/i18n';
import { usePath } from '@/lib/router';
import { Ask } from './ask/ask';
import { QuestionPage } from './question';
import { Settings } from './settings/settings';
import { Shell } from './shell';
import { Boundary, Down, NotFound } from './states';
import { TooltipProvider } from './ui/overlay';
import { Toaster } from './ui/toast';

/** The curve of every movement. Same as `--ease-out` in globals.css, which CSS transitions use by themselves. */
const EASE = [0.22, 0.8, 0.24, 1] as const;

const createClient = () =>
  new QueryClient({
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

export function Root() {
  const [client] = useState(createClient);
  return (
    <QueryClientProvider client={client}>
      <MotionConfig reducedMotion="user" transition={{ duration: 0.24, ease: EASE }}>
        <TooltipProvider delayDuration={400}>
          <Live>
            <App />
          </Live>
        </TooltipProvider>
      </MotionConfig>
    </QueryClientProvider>
  );
}

const browserLocale = () => (navigator.language.startsWith('fr') ? 'fr' : 'en');

function App() {
  const path = usePath();
  useFocusKept();
  const { data: settings, error, errorUpdateCount, refetch } = useSettings();
  const { mutate } = usePatchSettings();
  // Nobody has chosen a language yet: it is the browser's, and the models and the exported file follow it.
  const unset = settings?.locale === null;
  useEffect(() => void (unset && mutate({ locale: browserLocale() })), [unset, mutate]);
  if (!path || (!settings && !errorUpdateCount)) return null;
  const locale = settings?.locale ?? browserLocale();
  return (
    <Words locale={locale}>
      {settings ? (
        <Shell>
          <Boundary key={path}>
            <Screen path={path} />
          </Boundary>
        </Shell>
      ) : (
        <Down text={isRefusal(error) ? error.message : undefined} retry={() => void refetch()} />
      )}
      <Toaster />
    </Words>
  );
}

function Screen({ path }: { path: string }) {
  if (path === '/') return <Ask />;
  if (path === '/settings') return <Settings />;
  const number = path.match(/^\/q\/(\d+)$/)?.[1];
  return number ? <QuestionPage number={Number(number)} /> : <NotFound />;
}
