import type { Metadata } from 'next';
import { AgentsSettings } from '@/components/settings/agents';

export const metadata: Metadata = { title: 'Agents' };

export default function Page() {
  return <AgentsSettings />;
}
