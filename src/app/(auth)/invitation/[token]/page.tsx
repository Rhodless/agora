import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { InviteForm } from '@/components/auth/invite-form';
import { AuthColumn } from '@/components/auth/parts';
import { currentUser, inviteUser } from '@/lib/server/auth';

export const metadata: Metadata = { title: 'Invitation' };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  const user = inviteUser(token);
  if (user) {
    const me = await currentUser();
    return <InviteForm token={token} email={user.email} name={user.name} reset={user.status === 'active'} connected={me && me.id !== user.id ? me.name : undefined} />;
  }
  return (
    <AuthColumn title="Ce lien n’est plus valable" lead="Il a expiré, a déjà servi ou a été remplacé par un lien plus récent. Demandez-en un nouveau à un administrateur.">
      <Link
        href="/connexion"
        className="flex h-10 items-center justify-center rounded-md text-[15px] font-[550] shadow-[inset_0_0_0_1px_var(--color-line-strong)] transition-colors duration-100 hover:bg-hover active:bg-active"
      >
        Aller à la connexion
      </Link>
    </AuthColumn>
  );
}
