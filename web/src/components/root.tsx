'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { useState } from 'react';
import { isRefusal, useInstance } from '@/lib/client/api';
import { Live } from '@/lib/client/live';
import { Words } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import { usePath } from '@/lib/router';
import { Ask } from './ask/ask';
import { QuestionPage } from './question';
import { Settings } from './settings/settings';
import { Boundary, Down, NotFound } from './states';
import { Toaster } from './ui/toast';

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
        <Live>
          <App />
        </Live>
      </MotionConfig>
    </QueryClientProvider>
  );
}

function App() {
  const path = usePath();
  const { data: instance, error, refetch } = useInstance();
  if (!path || (!instance && !error)) return null;
  const locale = instance?.locale ?? (navigator.language.startsWith('fr') ? 'fr' : 'en');
  return (
    <Words locale={locale}>
      {instance ? (
        <Boundary key={path}>
          <Screen path={path} />
        </Boundary>
      ) : (
        <Down error={error} retry={() => void refetch()} />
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
