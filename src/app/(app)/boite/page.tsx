import type { Metadata } from 'next';
import { Inbox } from './inbox';

export const metadata: Metadata = { title: 'Boîte de réception' };

export default function Page() {
  return <Inbox />;
}
