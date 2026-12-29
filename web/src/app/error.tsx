'use client';

/** Last resort, for what `Boundary` could not catch. It uses nothing of the app, not even its words. */
export default function RootError() {
  return (
    <main className="flex h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <p>Agora could not start. Load the page again.</p>
      <button type="button" onClick={() => location.reload()} className="h-11 rounded-[9px] bg-blue px-4 text-white">
        Load again
      </button>
    </main>
  );
}
