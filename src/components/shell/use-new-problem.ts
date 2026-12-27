'use client';

import { useRouter } from 'next/navigation';
import { useCreateProblem } from '@/lib/client/api';
import type { ProblemStatus } from '@/lib/types';

/** Crée un problème vide et ouvre sa page. */
export function useNewProblem() {
  const router = useRouter();
  const { mutateAsync, isPending } = useCreateProblem();
  return {
    pending: isPending,
    create: (initial?: { status?: ProblemStatus; title?: string }) => {
      if (isPending) return;
      // mutateAsync : la page s'ouvre même si le bouton a disparu entre-temps (palette, menu). L'échec a déjà son toast.
      mutateAsync({ status: initial?.status, title: initial?.title }).then(
        (p) => router.push(`/p/${p.id}`),
        () => {},
      );
    },
  };
}
