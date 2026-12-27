'use client';

import { type ReactNode, useState } from 'react';
import { EMOJIS } from '@/components/problems/emojis';
import { EmojiGrid } from '@/components/problems/pickers';
import { Popover } from '@/components/ui/overlay';

// Les icônes de problème couvrent le travail ; une conversation a surtout besoin de visages et de gestes.
const FACES =
  '😀 sourire content|😄 rire joie|😂 larmes rire mdr|🙂 léger sourire|😉 clin œil|😊 ravi rougir|😍 amoureux yeux cœur|😎 lunettes cool|🤩 étoiles impressionné|🥳 fête célébration|😅 soulagement sueur|😬 gêne malaise|🙃 envers ironie|😐 neutre|😕 perplexe confus|😮 surprise étonné|😱 peur effroi|😢 triste larme|😭 pleurer sanglots|😤 agacé souffle|😡 colère fâché|😴 dormir fatigué|🤯 explosé incroyable|🤨 sceptique sourcil|🧐 monocle examiner|🤫 silence secret|🤝 accord poignée main|👍 pouce accord oui|👎 pouce désaccord non|👌 parfait ok|🤞 doigts croisés espoir|✌️ paix victoire|👏 bravo applaudissements|🙌 hourra mains levées|🙏 merci demande|💪 force effort|👋 bonjour salut|🫡 salut compris|🤷 haussement épaules sais pas|👇 dessous bas|👉 droite pointer|👀 yeux regarder suivre|❤️ cœur amour|💔 cœur brisé|🔥 feu génial|💯 cent parfait|🎉 fête bravo confettis|✨ étincelles nouveau'
    .split('|')
    .map((e) => ({ char: e.slice(0, e.indexOf(' ')), words: e.slice(e.indexOf(' ') + 1) }));

const seen = new Set(FACES.map((e) => e.char));
const REST = [{ group: 'Visages et gestes', items: FACES }, ...EMOJIS.map((g) => ({ ...g, items: g.items.filter((e) => !seen.has(e.char)) }))];
const known = REST.flatMap((g) => g.items);
const FREQUENT = ['👍', '✅', '👀', '❤️', '🎯', '🤔', '❌', '🚀'].map((char) => known.find((e) => e.char === char)!);
const GROUPS = [{ group: 'Fréquents', items: FREQUENT, shortcut: true }, ...REST];

/** Choix d'un emoji. `children` est le bouton qui l'ouvre. */
export function EmojiPicker({ onPick, children }: { onPick: (emoji: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover trigger={children} open={open} onOpenChange={setOpen} className="w-[312px]">
      <EmojiGrid
        groups={GROUPS}
        label="Chercher un emoji"
        onPick={(emoji) => {
          onPick(emoji);
          setOpen(false);
        }}
      />
    </Popover>
  );
}
