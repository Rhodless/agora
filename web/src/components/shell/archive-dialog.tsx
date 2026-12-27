'use client';

import { useRouter } from 'next/navigation';
import { ConfirmDialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDeleteProblem, useRestoreProblem } from '@/lib/client/api';

/** Archivage d'un problème, le même depuis sa page et depuis la barre latérale : confirmation, départ de la page, « Annuler ». */
export function ArchiveDialog({ problem: { id, title }, open, onOpenChange }: { problem: { id: string; title: string }; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const archive = useDeleteProblem();
  const restore = useRestoreProblem();

  // mutateAsync : la ligne ou la page a disparu avant la réponse et avant le clic sur « Annuler », la suite doit marcher quand même.
  const undo = () =>
    restore.mutateAsync(id).then(
      () => {
        toast.ok('Problème restauré');
        router.push(`/p/${id}`);
      },
      () => {},
    );
  const confirm = () =>
    archive.mutateAsync(id).then(
      () => {
        onOpenChange(false);
        toast.ok('Problème archivé', { label: 'Annuler', onClick: () => void undo() });
        if (location.pathname === `/p/${id}`) router.push('/');
      },
      () => onOpenChange(false),
    );

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Archiver « ${title || 'Sans titre'} » ?`}
      description="La page, ses solutions et sa conversation quittent les listes et la recherche pour toute l’équipe. Les réponses en cours sont arrêtées."
      action="Archiver"
      loading={archive.isPending}
      onConfirm={() => void confirm()}
    />
  );
}
