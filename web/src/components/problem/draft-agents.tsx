'use client';

import { CaretDownIcon } from '@phosphor-icons/react';
import { useState } from 'react';
import { alive, modelOf } from '@/components/models/util';
import { Button } from '@/components/ui/controls';
import { VendorMark } from '@/components/ui/display';
import { Menu, MenuItem } from '@/components/ui/overlay';
import { useAgents, useProviders } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { noteText, useT } from '@/lib/i18n';
import { local } from '@/lib/storage';
import type { Agent } from '@/lib/types';

const WRITER = 'writer';

/** Agents that can write a page, and the one chosen last on this browser, or the first that can answer. */
export function useWriters() {
  const { data } = useAgents();
  const { data: providers } = useProviders();
  const [last, setLast] = useState(() => local.read(WRITER, ''));
  const agents = alive(data ?? []).filter((a) => a.enabled);
  const able = agents.filter((a) => a.available);
  return {
    agents,
    /** Missing when nobody can answer. */
    writer: able.find((a) => a.id === last) ?? able[0],
    choose: (id: string) => {
      setLast(id);
      local.write(WRITER, id);
    },
    /** The tool or the key behind an agent, and its model. */
    behind: (a: Agent) => {
      const provider = providers?.find((p) => p.id === a.providerId);
      const model = modelOf(provider, a.model)?.name ?? a.model;
      return [provider?.label, model].filter(Boolean).join(', ');
    },
  };
}
type Writers = ReturnType<typeof useWriters>;

/** One line per agent. One that cannot answer says why. */
export function WriterItems({
  writers: { agents, behind },
  chosen,
  label,
  onPick,
}: {
  writers: Writers;
  /** Given, the menu is a choice among them. */
  chosen?: string;
  label: (a: Agent) => string;
  onPick: (id: string) => void;
}) {
  return agents.map((a) => (
    <MenuItem
      key={a.id}
      icon={<VendorMark vendor={a.vendor} className={cn(!a.available && 'grayscale')} />}
      checked={chosen === undefined ? undefined : a.id === chosen}
      disabled={!a.available}
      onSelect={() => onPick(a.id)}
    >
      <span className="block truncate">{label(a)}</span>
      <span className={cn('text-xs', a.available ? 'block truncate text-soft' : 'line-clamp-3 whitespace-normal')}>
        {a.available || !a.unavailable ? behind(a) : noteText(a.unavailable)}
      </span>
    </MenuItem>
  ));
}

/** Who writes: its mark, its name, and what is behind it. */
export function WriterPicker({ writers, writer }: { writers: Writers; writer: Agent }) {
  const t = useT('problem.draft');
  return (
    <Menu
      className="w-72"
      trigger={
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('agent', { name: writer.name })}
          className="min-w-0 shrink px-1.5 *:min-w-0 data-[state=open]:bg-hover"
        >
          <VendorMark vendor={writer.vendor} />
          <span className="truncate">{writer.name}</span>
          <span className="truncate font-[400] text-soft max-sm:hidden">{writers.behind(writer)}</span>
          <CaretDownIcon size={12} weight="bold" className="shrink-0 text-icon" />
        </Button>
      }
    >
      <WriterItems writers={writers} chosen={writer.id} label={(a) => a.name} onPick={writers.choose} />
    </Menu>
  );
}
