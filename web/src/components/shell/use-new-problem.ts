'use client';

import { useCreateProblem } from '@/lib/client/api';
import { navigate } from '@/lib/router';
import type { ProblemStatus } from '@/lib/types';

/** Creates an empty problem and opens its page. */
export function useNewProblem() {
  const { mutateAsync, isPending } = useCreateProblem();
  return {
    pending: isPending,
    create: (initial?: { status?: ProblemStatus; title?: string }) => {
      if (isPending) return;
      // mutateAsync: the page opens even if the button is gone by then (palette, menu). A failure already has its toast.
      mutateAsync({ status: initial?.status, title: initial?.title }).then(
        (p) => navigate(`/p/${p.id}`),
        () => {},
      );
    },
  };
}
