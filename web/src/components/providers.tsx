'use client';

import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { ApiError, isRefusal, keys } from '@/lib/client/api';
import { I18nProvider } from '@/lib/i18n';
import { EASE } from '@/lib/motion';
import { TooltipProvider } from './ui/overlay';
import { Toaster } from './ui/toast';

function createClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      // The session ended while the app was open: reading the account again sends to the sign-in page (root.tsx).
      onError: (e, q) => {
        if (e instanceof ApiError && e.status === 401 && q.queryKey[0] !== keys.me[0] && client.getQueryData(keys.me))
          void client.invalidateQueries({ queryKey: keys.me });
      },
    }),
    defaultOptions: {
      // The stream says what has changed, and a reconnection reads everything again (shell/stream.tsx): age says
      // nothing. `always`: the server can be on this machine or on the local network, with no internet at all.
      queries: {
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        networkMode: 'always',
        retry: (n, e) => n < 2 && !isRefusal(e),
      },
      mutations: { networkMode: 'always' },
    },
  });
  return client;
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(createClient);
  return (
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MotionConfig reducedMotion="user" transition={{ duration: 0.24, ease: EASE }}>
          <TooltipProvider delayDuration={350} skipDelayDuration={150}>
            {children}
            <Toaster />
          </TooltipProvider>
        </MotionConfig>
      </I18nProvider>
    </QueryClientProvider>
  );
}
