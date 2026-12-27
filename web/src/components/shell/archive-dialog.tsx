'use client';

import { ConfirmDialog } from '@/components/ui/overlay';
import { toast } from '@/components/ui/toast';
import { useDeleteProblem, useRestoreProblem } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { navigate } from '@/lib/router';

/** Archives a problem, the same way from its page and from the sidebar: confirmation, leaving the page, "Undo". */
export function ArchiveDialog({
  problem: { id, title },
  open,
  onOpenChange,
}: {
  problem: { id: string; title: string };
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const t = useT('shell');
  const words = useT('common');
  const archive = useDeleteProblem();
  const restore = useRestoreProblem();

  // mutateAsync: the row or the page is gone before the response and before a click on "Undo", what follows must work
  // anyway.
  const undo = () =>
    restore.mutateAsync(id).then(
      () => {
        toast.ok(t('restored'));
        navigate(`/p/${id}`);
      },
      () => {},
    );
  const confirm = () =>
    archive.mutateAsync(id).then(
      () => {
        onOpenChange(false);
        toast.ok(t('archived'), { label: words('undo'), onClick: () => void undo() });
        if (location.pathname === `/p/${id}`) navigate('/');
      },
      () => onOpenChange(false),
    );

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('archiveTitle', { title: title || words('untitled') })}
      description={t('archiveText')}
      action={t('archive')}
      loading={archive.isPending}
      onConfirm={() => void confirm()}
    />
  );
}
