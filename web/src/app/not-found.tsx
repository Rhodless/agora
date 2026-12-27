import type { Metadata } from 'next';
import Link from 'next/link';
import { Empty } from '@/components/ui/display';

export const metadata: Metadata = { title: 'Page introuvable' };

export default function NotFound() {
  return (
    <main className="flex h-dvh items-center justify-center">
      <Empty
        title="Cette page n’existe pas"
        action={
          <Link href="/" className="inline-flex h-8 items-center rounded-md bg-blue px-3 text-sm font-[550] text-white transition-colors duration-100 hover:bg-blue-hover">
            Voir les problèmes
          </Link>
        }
      >
        Le lien est incomplet, ou la page a été archivée.
      </Empty>
    </main>
  );
}
