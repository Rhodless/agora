'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { type ReactNode, useState } from 'react';
import { ApiError } from '@/lib/client/api';
import { I18nProvider } from '@/lib/i18n';
import { TooltipProvider } from './ui/overlay';
import { Toaster } from './ui/toast';

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500) },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <I18nProvider>
        <MotionConfig reducedMotion="user" transition={{ duration: 0.24, ease: [0.22, 0.8, 0.24, 1] }}>
          <TooltipProvider delayDuration={350} skipDelayDuration={150}>
            {children}
            <Toaster />
          </TooltipProvider>
        </MotionConfig>
      </I18nProvider>
    </QueryClientProvider>
  );
}
