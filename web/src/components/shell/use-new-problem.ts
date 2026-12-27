'use client';

import { useCreateProblem } from '@/lib/client/api';
import { navigate } from '@/lib/router';

/**
 * A double click lands after the server has answered: the button is active again, and would create a second problem for
 * the whole team.
 */
const DOUBLE_CLICK = 600;
let last = 0;

/** Creates an empty problem and opens its page. */
export function useNewProblem() {
  const { mutateAsync, isPending } = useCreateProblem();
  return {
    pending: isPending,
    /** `write`: the page opens on the request to an agent. */
    create: (initial?: { status?: string; title?: string; write?: boolean }) => {
      if (isPending || Date.now() - last < DOUBLE_CLICK) return;
      last = Date.now();
      // mutateAsync: the page opens even if the button is gone by then (palette, menu). A failure already has its
      // toast.
      mutateAsync({ status: initial?.status, title: initial?.title }).then(
        (p) => navigate(`/p/${p.id}`, { state: initial?.write ? { write: true } : null }),
        () => {},
      );
    },
  };
}
