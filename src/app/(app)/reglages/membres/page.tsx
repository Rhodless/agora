import type { Metadata } from 'next';
import { MembersSettings } from '@/components/settings/members';

export const metadata: Metadata = { title: 'Membres' };

export default function Page() {
  return <MembersSettings />;
}
