'use client';

import { Popover } from 'radix-ui';
import { type ReactNode, type Ref, useEffect, useEffectEvent, useId, useImperativeHandle, useState } from 'react';
import { modelOf } from '@/components/models/util';
import { useActiveOption } from '@/components/ui/active-option';
import { ActorAvatar } from '@/components/ui/display';
import { useDirectory, useProviders } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { fold } from '@/lib/fold';
import { noteText, useT, useWords } from '@/lib/i18n';
import { type ActorKind, type Agent, ALL_AGENTS } from '@/lib/types';

export interface MentionListHandle {
  /** Handles a key while the list is shown. False: the key goes back to the text field. */
  onKey: (key: string) => boolean;
  /** Whether a text typed after "@" can still name someone. */
  finds: (query: string) => boolean;
}

interface Item {
  id: string;
  kind: ActorKind;
  label: string;
  detail: string;
  /** Other words that find it, from their start. */
  also?: string[];
  /** Cannot answer: `detail` says why. */
  off?: boolean;
}

/** List of mentions, anchored above the text field (`children`). The focus stays in the editor `dom`. */
export function MentionList({
  query,
  dom,
  onPick,
  onClose,
  children,
  ref,
}: {
  /** Text typed after "@", or null when no mention is in progress. */
  query: string | null;
  dom: HTMLElement | undefined;
  onPick: (item: { id: string; label: string }) => void;
  onClose: () => void;
  children: ReactNode;
  ref: Ref<MentionListHandle>;
}) {
  const id = useId();
  const t = useT('composer');
  const common = useT('common');
  const settings = useT('settings');
  const { effort } = useWords();
  const { users, agents } = useDirectory();
  const { data: providers } = useProviders();
  const [at, setAt] = useState({ query: '', index: 0 });

  /** Model and reasoning an agent answers with, the provider's defaults included. */
  const setup = (a: Agent) => {
    const provider = providers?.find((p) => p.id === a.providerId);
    const known = modelOf(provider, a.model);
    const model = known?.name ?? a.model ?? provider?.defaultModel ?? common('default');
    const level = a.effort ?? known?.defaultEffort;
    return level ? t('modelEffort', { model, effort: effort(level) }) : model;
  };

  const on = agents.filter((a) => a.enabled);
  const ready = on.filter((a) => a.available);
  const row = (a: Agent): Item => ({
    id: a.id,
    kind: 'agent',
    label: a.name,
    detail: a.unavailable && !a.available ? noteText(a.unavailable) : setup(a),
    off: !a.available,
  });
  const all: Item[] = [
    ...(on.length > 1
      ? [
          {
            id: ALL_AGENTS,
            kind: 'agent' as const,
            label: common('agents'),
            // The label is a name, the same in most languages. People also type the word of their own.
            also: [ALL_AGENTS, fold(settings('nav.agents'))],
            off: !ready.length,
            detail:
              ready.length > 1 && ready.length < on.length
                ? t('someAgents', { count: ready.length, total: on.length })
                : t('allAgents', { count: ready.length }),
          },
        ]
      : []),
    ...ready.map(row),
    ...on.filter((a) => !a.available).map(row),
    ...users
      .filter((u) => u.status === 'active')
      .map((u) => ({
        id: u.id,
        kind: 'user' as const,
        label: u.name,
        detail: u.email ?? '',
        also: u.email ? [fold(u.email)] : [],
      })),
  ];
  const find = (text: string) => {
    const q = fold(text);
    const items = all.filter(
      (i) => ` ${fold(i.label)}`.includes(` ${q}`) || i.also?.some((word) => word.startsWith(q)),
    );
    // As in Slack, "@claude" followed by a space counts as a choice: left as text, it would call nobody.
    const typed =
      !items.length && /\S\s$/.test(q)
        ? all.find((i) => fold(i.label) === q.trim() || (i.id === ALL_AGENTS && i.also?.includes(q.trim())))
        : undefined;
    return { items, typed };
  };
  const { items, typed } = query === null ? { items: [] } : find(query);
  const open = items.length > 0;
  const index = at.query === query ? Math.min(at.index, items.length - 1) : 0;
  const select = (i: number) => setAt({ query: query ?? '', index: (i + items.length) % items.length });

  useImperativeHandle(ref, () => ({
    finds: (text) => {
      const found = find(text);
      return !!found.typed || found.items.length > 0;
    },
    onKey: (key) => {
      const item = items[index];
      if (!item) return false;
      if (key === 'ArrowDown') select(index + 1);
      else if (key === 'ArrowUp') select(index - 1);
      else if (key === 'Enter' || key === 'Tab') onPick(item);
      else if (key === 'Escape') onClose();
      else return false;
      return true;
    },
  }));

  const pickTyped = useEffectEvent(() => typed && onPick(typed));
  const typedId = typed?.id;
  useEffect(() => {
    if (typedId) pickTyped();
  }, [typedId]);

  useActiveOption(dom, id, open ? `${id}-${index}` : null);

  return (
    <Popover.Root open={open}>
      <Popover.Anchor asChild>{children}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          id={id}
          role="listbox"
          aria-label={t('mention')}
          side="top"
          align="start"
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          // Radix catches Escape before the editor: the list closes here, and only the list.
          onEscapeKeyDown={onClose}
          // Keeps the focus, and the keyboard on phones, in the text field.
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
              <ActorAvatar kind={item.kind} id={item.id} size={20} className={cn(item.off && 'grayscale')} />
              <span className={cn('max-w-[60%] shrink-0 truncate font-[550]', item.off && 'text-soft')}>
                {item.label}
              </span>
              {/* A sentence is worth two lines, a model name is not. */}
              <span
                className={cn(
                  'min-w-0 text-[13px] leading-[18px] text-soft',
                  item.off || item.id === ALL_AGENTS ? 'line-clamp-2' : 'truncate',
                )}
              >
                {item.detail}
              </span>
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
