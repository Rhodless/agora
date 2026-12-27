'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/controls';
import { Empty } from '@/components/ui/display';

export default function RootError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="flex h-dvh items-center justify-center">
      <Empty title="La page n’a pas pu s’afficher" action={<Button variant="primary" onClick={() => retry()}>Réessayer</Button>}>
        Une erreur est survenue. Vos données enregistrées ne sont pas touchées.
      </Empty>
    </main>
  );
}
