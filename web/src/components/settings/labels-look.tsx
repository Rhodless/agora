'use client';

import { PaletteIcon, ProhibitIcon } from '@phosphor-icons/react';
import { Tabs } from 'radix-ui';
import { type ReactNode, useId } from 'react';
import { useEmojis } from '@/components/problems/emojis';
import { EmojiGrid } from '@/components/problems/pickers';
import { IconButton } from '@/components/ui/controls';
import { Popover } from '@/components/ui/overlay';
import { Swatches } from '@/components/ui/swatches';
import { cn } from '@/lib/cn';
import { useT } from '@/lib/i18n';
import { ICONS, type Label, LabelIcon } from '@/lib/labels';

type Look = Partial<Pick<Label, 'color' | 'icon'>>;

/** Colour and icon of a status or a priority. Stays open: each choice shows at once on the row. */
export function LookPicker({
  label,
  value,
  onChange,
}: {
  label: string;
  value: Pick<Label, 'color' | 'icon'>;
  onChange: (look: Look) => void;
}) {
  return (
    <Popover
      align="end"
      className="max-h-(--radix-popover-content-available-height) w-[312px] overflow-y-auto"
      trigger={
        <IconButton label={label} className="data-[state=open]:bg-hover data-[state=open]:text-ink">
          <PaletteIcon size={16} weight="fill" className="text-icon" />
        </IconButton>
      }
    >
      <Choices value={value} onChange={onChange} />
    </Popover>
  );
}

const Title = ({ children }: { children: ReactNode }) => (
  <p className="px-1.5 pt-1.5 pb-1 text-xs font-[550] text-faint">{children}</p>
);

/** Apart from the button: a page has one per row, and only the open one needs the emojis. */
function Choices({ value: { color, icon }, onChange }: Pick<Parameters<typeof LookPicker>[0], 'value' | 'onChange'>) {
  const t = useT('settings.labels');
  const isEmoji = !!icon && !Object.hasOwn(ICONS, icon);
  return (
    <>
      <Title>{t('color')}</Title>
      <Swatches
        label={t('color')}
        value={color}
        onChange={(c) => onChange({ color: c as Label['color'] })}
        className="grid grid-cols-9 justify-items-center gap-0 py-1"
      />
      <Tabs.Root defaultValue={isEmoji ? 'emoji' : 'icon'} className="mt-2 border-t border-line pt-1">
        <Tabs.List aria-label={t('icon')} className="flex gap-1 px-0.5 pb-1">
          {(['icon', 'emoji'] as const).map((tab) => (
            <Tabs.Trigger
              key={tab}
              value={tab}
              className="flex h-7 items-center rounded-md px-2 text-[13px] text-soft transition-colors duration-100 hover:bg-hover hover:text-ink pointer-coarse:h-10 data-[state=active]:bg-active data-[state=active]:font-[550] data-[state=active]:text-ink"
            >
              {t(tab)}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        <Tabs.Content value="icon" className="outline-none">
          <Glyphs value={icon} onChange={(i) => onChange({ icon: i })} />
        </Tabs.Content>
        <Tabs.Content value="emoji" className="px-1 pt-1 outline-none">
          <Emojis value={isEmoji ? icon : ''} onPick={(i) => onChange({ icon: i })} />
        </Tabs.Content>
      </Tabs.Root>
    </>
  );
}

const Emojis = (p: { value: string; onPick: (emoji: string) => void }) => (
  <EmojiGrid groups={useEmojis()} label={useT('problems')('icon.search')} {...p} />
);

/** Radio buttons, so one stop for the Tab key and the arrows from one to the next. The first one is no icon. */
function Glyphs({ value, onChange }: { value: string; onChange: (icon: string) => void }) {
  const t = useT('settings.labels');
  const group = useId();
  return (
    <div role="radiogroup" aria-label={t('icon')} className="grid grid-cols-9 pb-0.5">
      {['', ...Object.keys(ICONS)].map((icon) => {
        const name = t(`icons.${icon || 'none'}` as 'icons.none');
        return (
          <label key={icon} title={name} className="relative cursor-pointer">
            <input
              type="radio"
              name={group}
              aria-label={name}
              checked={value === icon}
              onChange={() => onChange(icon)}
              className="peer sr-only"
            />
            <span
              className={cn(
                'flex h-8 items-center justify-center rounded-md text-soft transition-colors duration-100 hover:bg-hover hover:text-ink pointer-coarse:h-10',
                'peer-checked:bg-blue-wash peer-checked:text-blue-ink peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-blue',
              )}
            >
              {icon ? <LabelIcon icon={icon} size={18} /> : <ProhibitIcon aria-hidden size={18} weight="bold" />}
            </span>
          </label>
        );
      })}
    </div>
  );
}
