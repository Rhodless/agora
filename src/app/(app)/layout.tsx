import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Frame } from '@/components/shell/frame';
import { isCurrent, readPrefs, SHELL_COOKIE } from '@/components/shell/prefs';
import { currentUser } from '@/lib/server/auth';
import { listProblems } from '@/lib/server/store';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  if (!user) redirect((await headers()).get('x-connexion') ?? '/connexion');
  return (
    <Frame
      user={user}
      prefs={readPrefs((await cookies()).get(SHELL_COOKIE)?.value)}
      problems={listProblems(user.id).filter((p) => p.favorite || isCurrent(p))}
    >
      {children}
    </Frame>
  );
}
