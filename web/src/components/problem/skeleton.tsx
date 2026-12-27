'use client';

import { useSearchParams } from 'next/navigation';
import { MessagesSkeleton } from '@/components/chat/bits';
import { TopBar } from '@/components/shell/topbar';
import { Skeleton } from '@/components/ui/display';
import { cn } from '@/lib/cn';

/** Colonne de lecture : 720 px de texte, marges comprises. Partagée avec la page chargée pour que rien ne bouge. */
export const COLUMN = 'mx-auto w-full max-w-[816px] px-5 pt-14 pb-32 sm:px-12';

export type View = 'page' | 'double' | 'chat';
/** Vue demandée par l'adresse. Un lien vers un message ouvre le chat, sauf si l'adresse demande la page. */
export function viewOf(params: Pick<URLSearchParams, 'get'>, wide: boolean): View {
  const asked = params.get('vue');
  if (asked === 'page' || asked === 'chat') return asked;
  if (wide) return 'double';
  return params.get('fil') || params.get('message') ? 'chat' : 'page';
}

export const ProblemSkeleton = () => (
  <div role="status" aria-label="Chargement du problème" className={COLUMN}>
    <Skeleton className="mt-3 size-[60px] rounded-lg" />
    <Skeleton className="mt-5 h-[38px] w-3/4 sm:h-[46px]" />
    <div className="mt-4">
      {['w-20', 'w-16', 'w-28', 'w-36', 'w-40'].map((w) => (
        <div key={w} className="flex h-8 items-center pointer-coarse:h-10">
          <span className="w-32 shrink-0 sm:w-40">
            <Skeleton className="w-20" />
          </span>
          <Skeleton className={w} />
        </div>
      ))}
    </div>
    <div className="mt-8 h-[88px] space-y-3 pt-1">
      <Skeleton className="w-full" />
      <Skeleton className="w-3/5" />
    </div>
    <div className="mt-14 flex h-10 items-center justify-between pb-3">
      <Skeleton className="h-6 w-28" />
      <Skeleton className="h-7 w-40" />
    </div>
    {[0, 1].map((i) => (
      <div key={i} className="space-y-3 border-t border-line py-4">
        <Skeleton className="h-5 w-1/2" />
        <Skeleton className="w-32" />
        <Skeleton className="w-full" />
        <Skeleton className="w-2/3" />
      </div>
    ))}
  </div>
);

/**
 * Page entière en attente : pendant la navigation, et jusqu'à la fin de l'hydratation.
 * Le serveur ne connaît pas la largeur de l'écran : les deux dispositions sont écrites, le CSS choisit.
 */
export function ProblemLoading() {
  const params = useSearchParams();
  const wide = viewOf(params, true);
  const narrow = viewOf(params, false);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <TopBar crumbs={[{ label: 'Problèmes', href: '/' }]} />
      <div className="h-10 shrink-0 border-b border-line min-[1100px]:hidden" />
      <div className="flex min-h-0 flex-1 overflow-hidden border-line min-[1100px]:border-t">
        <div className={cn('min-w-0 flex-1', narrow === 'chat' && 'max-[1099px]:hidden', wide === 'chat' && 'min-[1100px]:hidden')}>
          <ProblemSkeleton />
        </div>
        <div
          className={cn(
            'flex min-w-0 flex-1 flex-col justify-end border-line',
            narrow === 'page' && 'max-[1099px]:hidden',
            wide === 'page' && 'min-[1100px]:hidden',
            wide === 'double' && 'min-[1100px]:w-[440px] min-[1100px]:flex-none min-[1100px]:border-l',
          )}
        >
          <div className="mx-auto w-full max-w-[880px]">
            <MessagesSkeleton rows={6} />
            {/* Le champ de saisie, à sa taille vide. */}
            <div className="px-4 pt-5 pb-3"><div className="h-[74px] rounded-lg border border-line-strong" /></div>
          </div>
        </div>
      </div>
    </div>
  );
}
