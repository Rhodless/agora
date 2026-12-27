import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Frame } from '@/components/shell/frame';
import { readPrefs, SHELL_COOKIE } from '@/components/shell/prefs';
import { currentUser } from '@/lib/server/auth';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await currentUser();
  if (!user) redirect('/connexion');
  return (
    <Frame user={user} prefs={readPrefs((await cookies()).get(SHELL_COOKIE)?.value)}>
      {children}
    </Frame>
  );
}
