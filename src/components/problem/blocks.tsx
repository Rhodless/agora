'use client';

import {
  CheckSquareIcon, CodeBlockIcon, type Icon, ListBulletsIcon, ListNumbersIcon, MinusIcon, QuotesIcon, TextHOneIcon, TextHThreeIcon, TextHTwoIcon, TextTIcon,
} from '@phosphor-icons/react';
import { type ChainedCommands, Extension, ReactRenderer } from '@tiptap/react';
import { Suggestion } from '@tiptap/suggestion';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { fold } from '@/lib/fold';

interface Block {
  label: string;
  /** Autres mots qui trouvent ce bloc. */
  words: string;
  icon: Icon;
  apply: (c: ChainedCommands) => ChainedCommands;
}

const BLOCKS: Block[] = [
  { label: 'Texte', words: 'paragraphe', icon: TextTIcon, apply: (c) => c.clearNodes() },
  { label: 'Titre 1', words: 'h1 grand', icon: TextHOneIcon, apply: (c) => c.setNode('heading', { level: 1 }) },
  { label: 'Titre 2', words: 'h2 moyen', icon: TextHTwoIcon, apply: (c) => c.setNode('heading', { level: 2 }) },
  { label: 'Titre 3', words: 'h3 petit', icon: TextHThreeIcon, apply: (c) => c.setNode('heading', { level: 3 }) },
  { label: 'Liste à puces', words: 'points', icon: ListBulletsIcon, apply: (c) => c.toggleBulletList() },
  { label: 'Liste numérotée', words: 'chiffres ordre', icon: ListNumbersIcon, apply: (c) => c.toggleOrderedList() },
  { label: 'Cases à cocher', words: 'taches todo liste', icon: CheckSquareIcon, apply: (c) => c.toggleTaskList() },
  { label: 'Citation', words: 'quote', icon: QuotesIcon, apply: (c) => c.toggleBlockquote() },
  { label: 'Code', words: 'bloc technique', icon: CodeBlockIcon, apply: (c) => c.toggleCodeBlock() },
  { label: 'Séparateur', words: 'ligne filet', icon: MinusIcon, apply: (c) => c.setHorizontalRule() },
];

const find = (query: string) => BLOCKS.filter((b) => fold(`${b.label} ${b.label.replaceAll(' ', '')} ${b.words}`).includes(fold(query)));

interface ListHandle {
  onKeyDown: (e: KeyboardEvent) => boolean;
}
interface ListProps {
  items: Block[];
  query: string;
  command: (b: Block) => void;
  ref?: Ref<ListHandle>;
}

function BlockList({ items, query, command, ref }: ListProps) {
  const [index, setIndex] = useState(0);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => void active.current?.scrollIntoView({ block: 'nearest' }), [index]);
  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      // Rien ne correspond : la touche garde son effet normal dans le texte.
      if (!items.length) return false;
      if (e.key === 'ArrowDown') setIndex((i) => (i + 1) % items.length);
      else if (e.key === 'ArrowUp') setIndex((i) => (i - 1 + items.length) % items.length);
      else if (e.key === 'Enter' || e.key === 'Tab') command(items[index] ?? items[0]);
      else return false;
      return true;
    },
  }));
  if (!items.length) return null;
  return (
    <div role="listbox" aria-label="Blocs" className="max-h-[328px] w-60 animate-pop overflow-y-auto rounded-lg bg-paper p-1 shadow-pop">
      {items.map((b, i) => (
        <button
          key={b.label}
          ref={i === index ? active : undefined}
          type="button"
          role="option"
          aria-selected={i === index}
          tabIndex={-1}
          onMouseMove={() => setIndex(i)}
          // Le curseur reste dans le texte : c'est là que le bloc s'insère.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => command(b)}
          className={cn('flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm pointer-coarse:h-10', i === index && 'bg-hover')}
        >
          <b.icon size={16} weight="bold" className="shrink-0 text-soft" />
          {b.label}
        </button>
      ))}
    </div>
  );
}

/** Menu « / » : filtre au clavier, insère un bloc à la place de la commande. */
export const SlashMenu = Extension.create({
  name: 'slashMenu',
  addProseMirrorPlugins() {
    return [
      Suggestion<Block, Block>({
        editor: this.editor,
        char: '/',
        decorationClass: 'slash-query',
        decorationContent: 'Filtrer…',
        // « /liste à puces » s'écrit avec ses espaces ; « TVA / HT » et un texte qui ne nomme aucun bloc restent du texte.
        allowSpaces: true,
        allow: ({ state, range }) => {
          const query = state.doc.textBetween(range.from + 1, range.to);
          return state.doc.resolve(range.from).parent.type.name !== 'codeBlock' && !/^\s/.test(query) && find(query).length > 0;
        },
        items: ({ query }) => find(query),
        command: ({ editor, range, props }) => void props.apply(editor.chain().focus().deleteRange(range)).run(),
        render: () => {
          let list: ReactRenderer<ListHandle, ListProps> | null = null;
          let unmount: (() => void) | undefined;
          return {
            onStart: (props) => {
              list = new ReactRenderer<ListHandle, ListProps>(BlockList, { editor: props.editor, props });
              list.element.style.zIndex = '50';
              unmount = props.mount(list.element);
            },
            onUpdate: (props) => list?.updateProps(props),
            onKeyDown: ({ event }) => list?.ref?.onKeyDown(event) ?? false,
            onExit: () => {
              unmount?.();
              list?.destroy();
              list = null;
            },
          };
        },
      }),
    ];
  },
});
