import type { Metadata } from 'next';
import { ConnectionsSettings } from '@/components/settings/connections';

export const metadata: Metadata = { title: 'Connexions' };

export default function Page() {
  return <ConnectionsSettings />;
}
