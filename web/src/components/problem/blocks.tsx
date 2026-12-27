'use client';

import {
  CheckSquareIcon, CodeBlockIcon, type Icon, ListBulletsIcon, ListNumbersIcon, MinusIcon, QuotesIcon, TextHOneIcon, TextHThreeIcon, TextHTwoIcon, TextTIcon,
} from '@phosphor-icons/react';
import { type ChainedCommands, Extension, ReactRenderer } from '@tiptap/react';
import { Suggestion } from '@tiptap/suggestion';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { cn } from '@/lib/cn';
import { fold } from '@/lib/fold';
import { useT } from '@/lib/i18n';
import en from '../../../messages/en/problem.json';

export type Words = ReturnType<typeof useT<'problem'>>;

interface Block {
  id: Exclude<keyof typeof en.blocks, 'label' | 'filter'>;
  icon: Icon;
  apply: (c: ChainedCommands) => ChainedCommands;
}

const BLOCKS: Block[] = [
  { id: 'text', icon: TextTIcon, apply: (c) => c.clearNodes() },
  { id: 'heading1', icon: TextHOneIcon, apply: (c) => c.setNode('heading', { level: 1 }) },
  { id: 'heading2', icon: TextHTwoIcon, apply: (c) => c.setNode('heading', { level: 2 }) },
  { id: 'heading3', icon: TextHThreeIcon, apply: (c) => c.setNode('heading', { level: 3 }) },
  { id: 'bullets', icon: ListBulletsIcon, apply: (c) => c.toggleBulletList() },
  { id: 'numbers', icon: ListNumbersIcon, apply: (c) => c.toggleOrderedList() },
  { id: 'tasks', icon: CheckSquareIcon, apply: (c) => c.toggleTaskList() },
  { id: 'quote', icon: QuotesIcon, apply: (c) => c.toggleBlockquote() },
  { id: 'code', icon: CodeBlockIcon, apply: (c) => c.toggleCodeBlock() },
  { id: 'divider', icon: MinusIcon, apply: (c) => c.setHorizontalRule() },
];

/** Finds a block by its name, with or without spaces, or by a related word: in the reader's language, and always in English. */
const find = (query: string, t: Words) =>
  BLOCKS.filter(({ id }) => {
    const names = [t(`blocks.${id}.name`), en.blocks[id].name];
    const all = [...names, ...names.map((n) => n.replaceAll(' ', '')), t(`blocks.${id}.words`), en.blocks[id].words];
    return fold(all.join('\n')).includes(fold(query));
  });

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
  const t = useT('problem');
  const [index, setIndex] = useState(0);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => setIndex(0), [query]);
  useEffect(() => void active.current?.scrollIntoView({ block: 'nearest' }), [index]);
  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      // Nothing matches: the key keeps its normal effect in the text.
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
    <div role="listbox" aria-label={t('blocks.label')} className="max-h-[328px] w-60 animate-pop overflow-y-auto rounded-lg bg-paper p-1 shadow-pop">
      {items.map((b, i) => (
        <button
          key={b.id}
          ref={i === index ? active : undefined}
          type="button"
          role="option"
          aria-selected={i === index}
          tabIndex={-1}
          onMouseMove={() => setIndex(i)}
          // The cursor stays in the text: that is where the block goes.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => command(b)}
          className={cn('flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm pointer-coarse:h-10', i === index && 'bg-hover')}
        >
          <b.icon size={16} weight="bold" className="shrink-0 text-soft" />
          <span className="truncate">{t(`blocks.${b.id}.name`)}</span>
        </button>
      ))}
    </div>
  );
}

/** "/" menu: filters from the keyboard, puts a block in place of the command. `words` gives the current language, which can change while the editor lives. */
export const slashMenu = (words: () => Words) => Extension.create({
  name: 'slashMenu',
  addProseMirrorPlugins() {
    return [
      Suggestion<Block, Block>({
        editor: this.editor,
        char: '/',
        decorationClass: 'slash-query',
        // "/numbered list" is typed with its spaces; "before / after" and a text that names no block stay text.
        allowSpaces: true,
        allow: ({ state, range }) => {
          const query = state.doc.textBetween(range.from + 1, range.to);
          return state.doc.resolve(range.from).parent.type.name !== 'codeBlock' && !/^\s/.test(query) && find(query, words()).length > 0;
        },
        items: ({ query }) => find(query, words()),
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
