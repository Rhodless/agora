'use client';

import { type ReactNode, useState } from 'react';
import { useEmojis } from '@/components/problems/emojis';
import { EmojiGrid } from '@/components/problems/pickers';
import { Popover } from '@/components/ui/overlay';
import { useT } from '@/lib/i18n';

/** Picks an emoji. `children` is the button that opens it. */
export function EmojiPicker({ onPick, children }: { onPick: (emoji: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover trigger={children} open={open} onOpenChange={setOpen} className="w-[312px]">
      <Grid
        onPick={(emoji) => {
          onPick(emoji);
          setOpen(false);
        }}
      />
    </Popover>
  );
}

function Grid({ onPick }: { onPick: (emoji: string) => void }) {
  const t = useT('composer');
  return <EmojiGrid groups={useEmojis('chat')} label={t('searchEmoji')} onPick={onPick} />;
}
