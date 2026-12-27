'use client';

import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import { EMOJIS } from '@/components/problems/emojis';
import { fold } from '@/components/problems/view';
import { Popover } from '@/components/ui/overlay';

const FREQUENT: [string, string][] = [
  ['👍', 'Pouce levé'], ['✅', 'Validé'], ['👀', 'Je regarde'], ['❤️', 'Cœur'], ['🎯', 'Dans le mille'], ['🤔', 'À réfléchir'], ['❌', 'Refusé'], ['🚀', 'On y va'],
];

// Les icônes de problème couvrent le travail ; une conversation a surtout besoin de visages et de gestes.
const FACES =
  '😀 sourire content|😄 rire joie|😂 larmes rire mdr|🙂 leger sourire|😉 clin oeil|😊 ravi rougir|😍 amoureux yeux coeur|😎 lunettes cool|🤩 etoiles impressionne|🥳 fete celebration|😅 soulagement sueur|😬 gene malaise|🙃 envers ironie|😐 neutre|😕 perplexe confus|😮 surprise etonne|😱 peur effroi|😢 triste larme|😭 pleurer sanglots|😤 agace souffle|😡 colere fache|😴 dormir fatigue|🤯 explose incroyable|🤨 sceptique sourcil|🧐 monocle examiner|🤫 silence secret|🤝 accord poignee main|👍 pouce accord oui|👎 pouce desaccord non|👌 parfait ok|🤞 doigts croises espoir|✌️ paix victoire|👏 bravo applaudissements|🙌 hourra mains levees|🙏 merci demande|💪 force effort|👋 bonjour salut|🫡 salut compris|🤷 haussement epaules sais pas|👇 dessous bas|👉 droite pointer|👀 yeux regarder suivre|❤️ coeur amour|💔 coeur brise|🔥 feu genial|💯 cent parfait|🎉 fete bravo confettis|✨ etincelles nouveau'
    .split('|')
    .map((e) => ({ char: e.slice(0, e.indexOf(' ')), words: e.slice(e.indexOf(' ') + 1) }));

const seen = new Set(FACES.map((e) => e.char));
const GROUPS = [{ group: 'Visages et gestes', items: FACES }, ...EMOJIS.map((g) => ({ ...g, items: g.items.filter((e) => !seen.has(e.char)) }))];

const CELL = 'flex h-9 items-center justify-center rounded-md text-[20px] leading-none select-none hover:bg-hover focus-visible:bg-hover active:bg-active';

/** Choix d'un emoji. `children` est le bouton qui l'ouvre. */
export function EmojiPicker({ onPick, children }: { onPick: (emoji: string) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover trigger={children} open={open} onOpenChange={setOpen} className="w-[304px]">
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
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const words = fold(q).split(/\s+/).filter(Boolean);
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((e) => words.every((w) => fold(`${g.group} ${e.words}`).includes(w))) })).filter((g) => g.items.length);

  // Les groupes n'ont pas tous des lignes pleines : haut et bas suivent la position à l'écran.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const all = [...(grid.current?.querySelectorAll('button') ?? [])];
    const from = all.indexOf(document.activeElement as HTMLButtonElement);
    if (from < 0) {
      if (e.key === 'Enter' && words.length && groups[0]) onPick(groups[0].items[0].char);
      else if (e.key === 'ArrowDown') all[0]?.focus();
      else return;
      return e.preventDefault();
    }
    const here = all[from];
    const row = (list: HTMLButtonElement[]) =>
      list.filter((b) => b.offsetTop === list[0].offsetTop).reduce<HTMLButtonElement | undefined>((best, b) => (best && Math.abs(best.offsetLeft - here.offsetLeft) <= Math.abs(b.offsetLeft - here.offsetLeft) ? best : b), undefined);
    if (e.key === 'ArrowRight') all[from + 1]?.focus();
    else if (e.key === 'ArrowLeft') all[from - 1]?.focus();
    else if (e.key === 'ArrowDown') row(all.filter((b) => b.offsetTop > here.offsetTop))?.focus();
    else if (e.key === 'ArrowUp') (row(all.filter((b) => b.offsetTop < here.offsetTop).reverse()) ?? input.current)?.focus();
    else return;
    e.preventDefault();
  };

  return (
    <div onKeyDown={onKeyDown}>
      <input
        ref={input}
        aria-label="Chercher un emoji"
        placeholder="Chercher un emoji"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        className="mb-1 h-8 w-full rounded-md bg-wash px-2.5 text-sm placeholder:text-faint"
      />
      <div ref={grid} className="h-64 overflow-y-auto">
        {!words.length && (
          <div role="group" aria-label="Fréquents" className="grid grid-cols-8 border-b border-line pb-1">
            {FREQUENT.map(([char, label]) => (
              <button key={char} type="button" aria-label={label} title={label} onClick={() => onPick(char)} className={CELL}>{char}</button>
            ))}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.group} role="group" aria-label={g.group}>
            <p className="px-1.5 pt-2.5 pb-1 text-xs font-[550] text-faint">{g.group}</p>
            <div className="grid grid-cols-8">
              {g.items.map((e) => (
                <button key={e.char} type="button" tabIndex={-1} aria-label={e.words} title={e.words.split(' ')[0]} onClick={() => onPick(e.char)} className={CELL}>{e.char}</button>
              ))}
            </div>
          </div>
        ))}
        {!groups.length && <p className="px-2 py-3 text-sm text-soft">Aucun emoji ne correspond.</p>}
      </div>
    </div>
  );
}
