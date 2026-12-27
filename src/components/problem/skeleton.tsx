import { TopBar } from '@/components/shell/topbar';
import { Skeleton } from '@/components/ui/display';

/** Colonne de lecture : 720 px de texte, marges comprises. Partagée avec la page chargée pour que rien ne bouge. */
export const COLUMN = 'mx-auto w-full max-w-[816px] px-5 pt-14 pb-32 sm:px-12';

export const ProblemSkeleton = () => (
  <div role="status" aria-label="Chargement du problème" className={COLUMN}>
    <Skeleton className="size-[60px] rounded-lg" />
    <Skeleton className="mt-5 h-10 w-3/4" />
    <div className="mt-6">
      {['w-20', 'w-16', 'w-28', 'w-36', 'w-40'].map((w) => (
        <div key={w} className="flex h-8 items-center">
          <span className="w-32 shrink-0 sm:w-40">
            <Skeleton className="w-20" />
          </span>
          <Skeleton className={w} />
        </div>
      ))}
    </div>
    <div className="mt-8 space-y-3">
      <Skeleton className="w-full" />
      <Skeleton className="w-11/12" />
      <Skeleton className="w-3/5" />
    </div>
    <div className="mt-16 flex items-center justify-between">
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-7 w-40" />
    </div>
    {[0, 1].map((i) => (
      <div key={i} className="mt-4 space-y-3 border-t border-line pt-5">
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="w-32" />
        <Skeleton className="w-full" />
        <Skeleton className="w-2/3" />
      </div>
    ))}
  </div>
);

/** Page entière en attente : pendant la navigation, et jusqu'à la fin de l'hydratation. */
export const ProblemLoading = () => (
  <div className="flex h-full min-h-0 flex-col">
    <TopBar crumbs={[{ label: 'Problèmes', href: '/' }]} />
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <div className="min-w-0 flex-1">
        <ProblemSkeleton />
      </div>
      <div className="w-[440px] shrink-0 border-l border-line max-[1099px]:hidden" />
    </div>
  </div>
);
