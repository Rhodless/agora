'use client';

import { useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, type ReactNode, useState } from 'react';
import { keys } from '@/lib/client/api';
import type { ProblemSummary, User } from '@/lib/types';
import { Palette } from './palette';
import type { ShellPrefs } from './prefs';
import { Sidebar } from './sidebar';
import { StreamProvider } from './stream';
import { ShellProvider, useShell } from './use-shell';

/** Coquille de l'app : barre latérale, colonne principale, temps réel et palette, montés une seule fois. */
export function Frame({ user, prefs, problems, children }: { user: User; prefs: ShellPrefs; problems: ProblemSummary[]; children: ReactNode }) {
  const qc = useQueryClient();
  // Avant le premier rendu des enfants : `useMe` a sa réponse sans aller-retour.
  useState(() => qc.setQueryData(keys.me, user));
  return (
    <ShellProvider initial={prefs}>
      <StreamProvider>
        <Columns problems={problems}>{children}</Columns>
        <Palette />
      </StreamProvider>
    </ShellProvider>
  );
}

function Columns({ problems, children }: { problems: ProblemSummary[]; children: ReactNode }) {
  const { prefs, mobile, drawer } = useShell();
  return (
    <div id="coquille" className="group/shell flex h-dvh overflow-hidden" style={{ '--side-w': `${prefs.width}px` } as CSSProperties}>
      <Sidebar initial={problems} />
      <div inert={mobile && drawer} className="relative flex h-full min-w-0 flex-1 flex-col overflow-y-auto">
        {children}
      </div>
    </div>
  );
}
