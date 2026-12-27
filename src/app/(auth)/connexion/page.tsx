import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { LoginForm } from '@/components/auth/login-form';
import { safeReturn } from '@/components/auth/rules';
import { currentUser } from '@/lib/server/auth';

export const metadata: Metadata = { title: 'Connexion' };

export default async function Page({ searchParams }: { searchParams: Promise<{ retour?: string | string[] }> }) {
  const to = safeReturn((await searchParams).retour);
  if (await currentUser()) redirect(to);
  return <LoginForm to={to} />;
}
