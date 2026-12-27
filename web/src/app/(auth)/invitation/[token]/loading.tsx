import { AuthColumn } from '@/components/auth/parts';
import { Skeleton } from '@/components/ui/display';

/** Même gabarit que le formulaire : titre, phrase, trois champs, bouton. */
export default function Loading() {
  return (
    <AuthColumn title={<Skeleton className="h-[27px] w-52" />} lead={<Skeleton className="h-[22px] w-full" />}>
      <div className="space-y-4" role="status" aria-label="Chargement de l’invitation">
        {[16, 10, 24].map((w) => (
          <div key={w}>
            <Skeleton className="mb-1.5 h-[17px]" />
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
        <Skeleton className="h-10 w-full" />
      </div>
    </AuthColumn>
  );
}
