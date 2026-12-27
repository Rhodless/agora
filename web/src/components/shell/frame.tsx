'use client';

import { type CSSProperties, type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/display';
import { useAgents, useMe, useNotifications, useProblems, useUsers } from '@/lib/client/api';
import { cameByHistory, usePath } from '@/lib/router';
import { Palette } from './palette';
import { readPrefs, SHELL_KEY } from './prefs';
import { FooterLoading, Logo, RowsLoading, Sidebar } from './sidebar';
import { Boundary } from './states';
import { StreamProvider } from './stream';
import { ShellProvider, useShell } from './use-shell';

/** Shell of the app: sidebar, main column, live events and palette, mounted once. */
export function Frame({ children }: { children: ReactNode }) {
  const signedIn = !!useMe().data;
  if (!signedIn) return <Loading />;
  return (
    <ShellProvider>
      <StreamProvider>
        <Columns>{children}</Columns>
        <Palette />
      </StreamProvider>
    </ShellProvider>
  );
}

function Columns({ children }: { children: ReactNode }) {
  const { prefs, mobile, drawer } = useShell();
  const path = usePath();
  const column = useRef<HTMLElement>(null);
  const [tops] = useState(() => new Map<string, number>());
  // A new page starts at its top; a step back finds the list where it was left.
  useLayoutEffect(() => {
    const el = column.current;
    if (!el || !path) return;
    el.scrollTop = cameByHistory() ? (tops.get(path) ?? 0) : 0;
    const keep = () => tops.set(path, el.scrollTop);
    el.addEventListener('scroll', keep, { passive: true });
    return () => el.removeEventListener('scroll', keep);
  }, [path, tops]);
  return (
    <div id="shell" className="group/shell flex h-dvh overflow-hidden" style={{ '--side-w': `${prefs.width}px` } as CSSProperties}>
      <Sidebar />
      <main ref={column} inert={mobile && drawer} className="relative flex h-full min-w-0 flex-1 flex-col overflow-y-auto">
        <Boundary framed at={path}>{children}</Boundary>
      </main>
    </div>
  );
}

/** The first screen needs them all: asked for together with the account, not after it. */
function Early() {
  useProblems();
  useNotifications();
  useAgents();
  useUsers();
  return null;
}

/** Drawn while the account is read. Fades in late: a quick answer never shows it. */
function Loading() {
  const [stored] = useState(() => localStorage.getItem(SHELL_KEY));
  const prefs = readPrefs(stored);
  return (
    <div aria-busy className="flex h-dvh animate-late overflow-hidden">
      {/* Someone was signed in here before: most likely they still are. */}
      {stored && <Early />}
      {prefs.open && (
        <div style={{ width: prefs.width }} className="flex shrink-0 flex-col border-r border-line bg-side max-md:hidden">
          <div className="flex h-11 shrink-0 items-center gap-2 px-3.5">
            <Logo />
            <Skeleton className="h-3.5 w-24" />
          </div>
          <div className="px-2 pt-1 pb-2"><RowsLoading widths={[52, 64, 48]} /></div>
          <div className="mt-2 flex-1 px-2">
            <div className="flex h-[26px] items-center px-2"><Skeleton className="h-2.5 w-16" /></div>
            <RowsLoading />
          </div>
          <div className="border-t border-line p-2"><RowsLoading widths={[44]} /><FooterLoading /></div>
        </div>
      )}
    </div>
  );
}
