'use client';

import { Popover } from 'radix-ui';
import { type ReactNode, type Ref, useEffect, useId, useImperativeHandle, useState } from 'react';
import { fold } from '@/lib/fold';
import { ActorAvatar } from '@/components/ui/display';
import { useDirectory, useModels } from '@/lib/client/api';
import { modelDetail } from '@/lib/labels';
import { type ActorKind, ALL_AGENTS } from '@/lib/types';

export interface MentionListHandle {
  /** Traite une touche quand la liste est affichée. Faux : la touche revient au champ. */
  onKey: (key: string) => boolean;
}

interface Item {
  id: string;
  kind: ActorKind;
  label: string;
  detail: string;
}

/** Liste des mentions, ancrée au-dessus du champ (`children`). Le focus reste dans l'éditeur `dom`. */
export function MentionList({ query, dom, onPick, onClose, children, ref }: {
  /** Texte tapé après « @ », ou null quand aucune mention n'est en cours. */
  query: string | null;
  dom: HTMLElement | undefined;
  onPick: (item: { id: string; label: string }) => void;
  onClose: () => void;
  children: ReactNode;
  ref: Ref<MentionListHandle>;
}) {
  const id = useId();
  const { users, agents } = useDirectory();
  const { data: models } = useModels();
  const [at, setAt] = useState({ query: '', index: 0 });

  const on = agents.filter((a) => a.enabled);
  const q = fold(query ?? '');
  const all: Item[] = query === null
    ? []
    : [
        ...(on.length > 1 ? [{ id: ALL_AGENTS, kind: 'agent' as const, label: 'Agents', detail: 'Tous débattent, vous recevez le consensus' }] : []),
        ...on.map((a) => ({ id: a.id, kind: 'agent' as const, label: a.name, detail: modelDetail(a, models) })),
        ...users.filter((u) => u.status === 'active').map((u) => ({ id: u.id, kind: 'user' as const, label: u.name, detail: u.email })),
      ];
  const items = all.filter((i) => ` ${fold(i.label)}`.includes(` ${q}`) || (i.kind === 'user' && i.detail.startsWith(q)));
  // Comme dans Slack, « @claude » suivi d'une espace vaut un choix : resté en texte, il n'appellerait personne.
  const typed = !items.length && /\S\s$/.test(q) ? all.find((i) => fold(i.label) === q.trim()) : undefined;
  const open = items.length > 0;
  const index = at.query === query ? Math.min(at.index, items.length - 1) : 0;
  const select = (i: number) => setAt({ query: query ?? '', index: (i + items.length) % items.length });

  useImperativeHandle(ref, () => ({
    onKey: (key) => {
      if (!open) return false;
      if (key === 'ArrowDown') select(index + 1);
      else if (key === 'ArrowUp') select(index - 1);
      else if (key === 'Enter' || key === 'Tab') onPick(items[index]);
      else if (key === 'Escape') onClose();
      else return false;
      return true;
    },
  }));

  useEffect(() => {
    if (typed) onPick(typed);
  }, [typed?.id]);

  // Le lecteur d'écran suit la sélection alors que le focus reste dans le texte.
  useEffect(() => {
    if (!dom || !open) return;
    dom.setAttribute('aria-controls', id);
    dom.setAttribute('aria-activedescendant', `${id}-${index}`);
    document.getElementById(`${id}-${index}`)?.scrollIntoView({ block: 'nearest' });
    return () => {
      dom.removeAttribute('aria-controls');
      dom.removeAttribute('aria-activedescendant');
    };
  }, [dom, id, index, open]);

  return (
    <Popover.Root open={open}>
      <Popover.Anchor asChild>{children}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          id={id}
          role="listbox"
          aria-label="Mentionner"
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // Radix intercepte Échap avant l'éditeur : la liste se ferme ici, et elle seule.
          onEscapeKeyDown={onClose}
          // Garde le focus, et sur mobile le clavier, dans le champ.
          onMouseDown={(e) => e.preventDefault()}
          className="z-50 max-h-[min(320px,var(--radix-popover-content-available-height))] w-(--radix-popover-trigger-width) max-w-[440px] min-w-60 origin-(--radix-popover-content-transform-origin) overflow-y-auto rounded-lg bg-paper p-1 shadow-pop outline-none data-[state=open]:animate-pop"
        >
          {items.map((item, i) => (
            <div
              key={item.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === index}
              onMouseMove={() => i !== index && select(i)}
              onClick={() => onPick(item)}
              className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-sm select-none aria-selected:bg-hover pointer-coarse:min-h-10"
            >
              <ActorAvatar kind={item.kind} id={item.id} size={20} />
              <span className="shrink-0 font-[550]">{item.label}</span>
              <span className="min-w-0 truncate text-[13px] text-soft">{item.detail}</span>
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
