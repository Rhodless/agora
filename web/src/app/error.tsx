'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Button } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';

export default function RootError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const qc = useQueryClient();
  useEffect(() => console.error(error), [error]);
  // La donnée fautive est peut-être en cache : sans la relire, la même erreur reviendrait.
  const again = () => {
    void qc.resetQueries();
    retry();
  };
  return (
    <main className="flex h-dvh items-center justify-center">
      <Empty title="La page n’a pas pu s’afficher" action={<Button variant="primary" onClick={again}>Réessayer</Button>}>
        Une erreur est survenue. Vos données enregistrées ne sont pas touchées.
      </Empty>
    </main>
  );
}
