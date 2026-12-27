'use client';

import { type CSSProperties, type ReactNode, useState } from 'react';
import { Skeleton } from '@/components/ui/display';
import {
  useAgents,
  useLabelData,
  useMe,
  useMessages,
  useNotifications,
  useProblem,
  useProblems,
  useUsers,
} from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { LabelsProvider } from '@/lib/labels';
import { useKeptScroll, usePath } from '@/lib/router';
import { local } from '@/lib/storage';
import { Palette } from './palette';
import { readPrefs } from './prefs';
import { FooterLoading, Logo, RowsLoading, Sidebar } from './sidebar';
import { Boundary } from './states';
import { OfflineBar, StreamProvider } from './stream';
import { ShellProvider, useShell } from './use-shell';

/**
 * Shell of the app: sidebar, main column, live events and palette, mounted once. `ready`: the workspace and its
 * language are known.
 */
export function Frame({ ready, children }: { ready: boolean; children: ReactNode }) {
  const signedIn = !!useMe().data;
  if (!signedIn || !ready) return <FrameSkeleton />;
  return (
    <ShellProvider>
      <StreamProvider>
        <LabelsProvider>
          <ShellColumns>{children}</ShellColumns>
          <Palette />
        </LabelsProvider>
      </StreamProvider>
    </ShellProvider>
  );
}

function ShellColumns({ children }: { children: ReactNode }) {
  const t = useT('shell');
  const { prefs, mobile, drawer } = useShell();
  const path = usePath();
  const column = useKeptScroll<HTMLElement>(path);
  return (
    <div
      id="shell"
      className="group/shell flex h-dvh overflow-hidden"
      style={{ '--side-w': `${prefs.width}px` } as CSSProperties}
    >
      {/* biome-ignore lint/a11y/useValidAnchor: a link for screen readers, which look for one. */}
      <a
        href="#content"
        // Not a step in the history: only the focus moves.
        onClick={(e) => (e.preventDefault(), document.getElementById('content')?.focus())}
        className="fixed top-2 left-2 z-50 flex h-8 -translate-y-14 items-center rounded-md bg-paper px-3 text-sm font-[550] focus:translate-y-0 focus:shadow-pop"
      >
        {t('skip')}
      </a>
      <Sidebar />
      <div className="flex h-full min-w-0 flex-1 flex-col">
        <OfflineBar />
        <main
          ref={column}
          id="content"
          tabIndex={-1}
          inert={mobile && drawer}
          className="relative flex min-h-0 flex-1 flex-col overflow-y-auto outline-none"
        >
          <Boundary framed at={path}>
            {children}
          </Boundary>
        </main>
      </div>
    </div>
  );
}

/** The first screen needs them all: asked for together with the account, not after it. */
function Early() {
  useProblems();
  useLabelData();
  useNotifications();
  useAgents();
  useUsers();
  const problem = usePath()?.match(/^\/p\/([\w-]+)$/)?.[1];
  return problem && <EarlyProblem id={problem} />;
}
function EarlyProblem({ id }: { id: string }) {
  useProblem(id);
  useMessages(id);
  return null;
}

/** Drawn while the account is read. Fades in late: a quick answer never shows it. */
function FrameSkeleton() {
  const [kept] = useState(() => local.read('shell', null));
  const prefs = readPrefs(kept);
  return (
    <div aria-busy className="flex h-dvh animate-late overflow-hidden">
      {/* Someone was signed in here before: most likely they still are. */}
      {kept && <Early />}
      {prefs.open && (
        <div
          style={{ width: prefs.width }}
          className="flex shrink-0 flex-col border-r border-line bg-side max-md:hidden"
        >
          <div className="flex h-11 shrink-0 items-center gap-2 px-3.5">
            <Logo />
            <Skeleton className="h-3.5 w-24" />
          </div>
          <div className="px-2 pt-1 pb-2">
            <RowsLoading widths={[52, 64, 48]} />
          </div>
          <div className="mt-2 flex-1 px-2">
            <div className="flex h-[26px] items-center px-2">
              <Skeleton className="h-2.5 w-16" />
            </div>
            <RowsLoading />
          </div>
          <div className="border-t border-line p-2">
            <RowsLoading widths={[44]} />
            <FooterLoading />
          </div>
        </div>
      )}
    </div>
  );
}
