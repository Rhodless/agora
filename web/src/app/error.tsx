'use client';

import { useEffect } from 'react';
import { common } from '@/lib/i18n';

/** Last resort, for what `Boundary` (src/components/shell/states.tsx) could not catch: outside of every provider. */
export default function RootError({ error }: { error: Error }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-[15px] font-semibold">{common('crashed')}</p>
      <button
        type="button"
        onClick={() => location.reload()}
        className="h-8 rounded-md bg-blue px-3 text-sm font-[550] text-white hover:bg-blue-hover"
      >
        {common('retry')}
      </button>
    </main>
  );
}
