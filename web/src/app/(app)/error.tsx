'use client';

import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect } from 'react';
import { TopBar } from '@/components/shell/topbar';
import { Button } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';

/** Même message que la racine, mais la barre latérale reste utilisable. */
export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const qc = useQueryClient();
  useEffect(() => console.error(error), [error]);
  // La donnée fautive est peut-être en cache : sans la relire, la même erreur reviendrait.
  const again = () => {
    void qc.resetQueries();
    retry();
  };
  return (
    <>
      <TopBar crumbs={[{ label: 'Erreur' }]} />
      <main className="flex flex-1 items-center justify-center">
        <Empty
          title="La page n’a pas pu s’afficher"
          action={
            <div className="flex items-center gap-2">
              <Button variant="primary" onClick={again}>Réessayer</Button>
              <Link href="/" className="inline-flex h-8 items-center rounded-md px-3 text-sm font-[550] transition-colors duration-100 hover:bg-hover">Voir les problèmes</Link>
            </div>
          }
        >
          Une erreur est survenue. Vos données enregistrées ne sont pas touchées.
        </Empty>
      </main>
    </>
  );
}
