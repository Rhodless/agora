import type { Metadata } from 'next';
import { AccountSettings } from '@/components/settings/account';

export const metadata: Metadata = { title: 'Mon compte' };

export default function Page() {
  return <AccountSettings />;
}
