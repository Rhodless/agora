'use client';

import { DotsThreeIcon, PencilSimpleIcon } from '@phosphor-icons/react';
import { useRef, useState } from 'react';
import { nameToSave } from '@/components/settings/labels-rules';
import { IconButton, Input } from '@/components/ui/controls';
import { Popover } from '@/components/ui/overlay';
import { Swatches } from '@/components/ui/swatches';
import { useLabelData, useMe, usePatchStatus } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import type { StatusLabel } from '@/lib/labels';
import { isComposing } from '@/lib/platform';
import { Link } from '@/lib/router';

/** Name and colour of a column, changed where it stands. For admins. */
export function ColumnMenu({ status }: { status: StatusLabel }) {
  const t = useT('problems');
  const [open, setOpen] = useState(false);
  if (useMe().data?.role !== 'admin') return null;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      className="w-72"
      trigger={
        <IconButton
          size={24}
          label={t('edit.status', { name: status.name })}
          className="ml-auto opacity-0 group-hover/column:opacity-100 focus-visible:opacity-100 data-[state=open]:bg-hover data-[state=open]:opacity-100 pointer-coarse:opacity-100"
        >
          <DotsThreeIcon size={18} weight="bold" />
        </IconButton>
      }
    >
      <ColumnForm status={status} close={() => setOpen(false)} />
    </Popover>
  );
}

function ColumnForm({ status, close }: { status: StatusLabel; close: () => void }) {
  const t = useT('problems');
  const c = useT('common');
  const { data } = useLabelData();
  const { mutate } = usePatchStatus();
  const [name, setName] = useState(status.name);
  const kept = useRef(true);
  const save = (then?: () => void) => {
    const key = `status.${status.id}` as 'status.open';
    const stored = data?.statuses.find((s) => s.id === status.id)?.name ?? null;
    const next = nameToSave(name, stored, c.has(key) ? c(key) : null);
    if (!kept.current) return;
    // A refused name stays in the field, where it can be changed.
    if (next === undefined) then?.();
    else mutate({ id: status.id, name: next }, { onSuccess: then });
  };
  return (
    <>
      <div className="p-1">
        <Input
          autoFocus
          aria-label={t('edit.name')}
          value={name}
          maxLength={40}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => save()}
          onKeyDown={(e) => {
            if (isComposing(e)) return;
            if (e.key === 'Escape') kept.current = false;
            if (e.key === 'Enter') save(() => ((kept.current = false), close()));
          }}
        />
        <Swatches
          label={t('edit.color')}
          value={status.color}
          onChange={(color) => mutate({ id: status.id, color })}
          className="justify-between px-0.5 pt-3 pb-1.5"
        />
      </div>
      <div className="mt-1 border-t border-line pt-1">
        <Link
          href="/settings/labels"
          className="flex min-h-7 items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-hover pointer-coarse:min-h-10"
        >
          <PencilSimpleIcon size={16} weight="fill" className="text-soft" />
          {t('edit.statuses')}
        </Link>
      </div>
    </>
  );
}
