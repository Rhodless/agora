import type { Metadata } from 'next';
import { DebatesSettings } from '@/components/settings/debates';

export const metadata: Metadata = { title: 'Débats' };

export default function Page() {
  return <DebatesSettings />;
}
