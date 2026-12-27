'use client';

import {
  ArrowDownIcon,
  ArrowsClockwiseIcon,
  ArrowUpIcon,
  CheckSquareIcon,
  CodeBlockIcon,
  CopyIcon,
  type Icon,
  ListBulletsIcon,
  ListNumbersIcon,
  MinusIcon,
  QuotesIcon,
  TextHOneIcon,
  TextHThreeIcon,
  TextHTwoIcon,
  TextTIcon,
  TrashIcon,
} from '@phosphor-icons/react';
import type { Transaction } from '@tiptap/pm/state';
import { type ChainedCommands, type Editor, Extension, ReactRenderer } from '@tiptap/react';
import { Suggestion } from '@tiptap/suggestion';
import { type Ref, useId, useImperativeHandle, useState } from 'react';
import { useActiveOption } from '@/components/ui/active-option';
import { MenuItem, MenuLabel, MenuSeparator, SubMenu } from '@/components/ui/overlay';
import { cn } from '@/lib/cn';
import { fold } from '@/lib/fold';
import { useT } from '@/lib/i18n';
import { MOD } from '@/lib/platform';
import en from '../../../messages/en/problem.json';
import {
  addBelow,
  blocksAt,
  canTurn,
  duplicate,
  findSlash,
  type Kind,
  kindOf,
  type Range,
  remove,
  step,
  turnInto,
} from './blocks-move';

export type Words = ReturnType<typeof useT<'problem'>>;

interface Block {
  id: Kind | 'divider';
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

/**
 * Finds a block by its name, with or without spaces, or by a related word: in the reader's language, and always in
 * English.
 */
const find = (query: string, t: Words) =>
  BLOCKS.filter(({ id }) => {
    const names = [t(`blocks.${id}.name`), en.blocks[id].name];
    const all = [...names, ...names.map((n) => n.replaceAll(' ', '')), t(`blocks.${id}.words`), en.blocks[id].words];
    // A Japanese keyboard types wide digits and letters.
    return fold(all.join('\n')).includes(fold(query.normalize('NFKC')));
  });

interface ListHandle {
  onKeyDown: (e: KeyboardEvent) => boolean;
}
interface ListProps {
  editor: Editor;
  items: Block[];
  query: string;
  command: (b: Block) => void;
  ref?: Ref<ListHandle>;
}

function BlockList({ editor, items, query, command, ref }: ListProps) {
  const t = useT('problem');
  const id = useId();
  const [at, setAt] = useState({ query, index: 0 });
  const index = at.query === query ? Math.min(at.index, items.length - 1) : 0;
  const select = (i: number) => setAt({ query, index: (i + items.length) % items.length });
  useActiveOption(editor.view.dom, id, items.length ? `${id}-${index}` : null);
  useImperativeHandle(ref, () => ({
    onKeyDown: (e) => {
      const block = items[index];
      // Nothing matches: the key keeps its normal effect in the text.
      if (!block) return false;
      if (e.key === 'ArrowDown') select(index + 1);
      else if (e.key === 'ArrowUp') select(index - 1);
      else if (e.key === 'Enter' || e.key === 'Tab') command(block);
      else return false;
      return true;
    },
  }));
  if (!items.length) return null;
  return (
    <div
      id={id}
      role="listbox"
      aria-label={t('blocks.label')}
      className="max-h-[328px] w-60 animate-pop overflow-y-auto rounded-lg bg-paper p-1 shadow-pop"
    >
      {items.map((b, i) => (
        <button
          key={b.id}
          id={`${id}-${i}`}
          type="button"
          role="option"
          aria-selected={i === index}
          tabIndex={-1}
          onMouseMove={() => i !== index && select(i)}
          // The cursor stays in the text: that is where the block goes.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => command(b)}
          className={cn(
            'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm pointer-coarse:h-10',
            i === index && 'bg-hover',
          )}
        >
          <b.icon size={16} weight="bold" className="shrink-0 text-soft" />
          <span className="truncate">{t(`blocks.${b.id}.name`)}</span>
        </button>
      ))}
    </div>
  );
}

/** Editors where "+" typed the "/": it was never a text of the person, so it leaves with the menu. */
const added = new WeakSet<Editor>();

/** Puts the cursor on an empty line under the blocks, and opens the "/" menu there. */
export function addWithMenu(editor: Editor, range: Range) {
  const { tr } = editor.state;
  addBelow(tr, range);
  added.add(editor);
  editor.view.dispatch(tr.insertText('/').scrollIntoView());
  editor.view.focus();
}

/**
 * "/" menu: filters from the keyboard, puts a block in place of the command. `words` gives the current language, which
 * can change while the editor lives.
 */
export const slashMenu = (words: () => Words) =>
  Extension.create({
    name: 'slashMenu',
    addProseMirrorPlugins() {
      return [
        Suggestion<Block, Block>({
          editor: this.editor,
          char: '/',
          findSuggestionMatch: findSlash,
          decorationClass: 'slash-query',
          // "/numbered list" is typed with its spaces; "before / after" and a text that names no block stay text.
          allowSpaces: true,
          allow: ({ editor, state, range, isActive }) => {
            const query = state.doc.textBetween(range.from + 1, range.to);
            return (
              state.doc.resolve(range.from).parent.type.name !== 'codeBlock' &&
              !/^\s/.test(query) &&
              // A Japanese or Chinese word goes through letters that name nothing.
              (find(query, words()).length > 0 || (!!isActive && editor.view.composing))
            );
          },
          items: ({ query }) => find(query, words()),
          command: ({ editor, range, props: { id, apply } }) => {
            added.delete(editor);
            const chain = editor.chain().focus().deleteRange(range);
            // In a quote, only the line changes. Elsewhere the block does, and it leaves its list if it must.
            if (id === 'divider' || editor.isActive('blockquote')) apply(chain).run();
            else chain.command(({ tr }) => turnInto(tr, blocksAt(tr.selection)!, id)).run();
          },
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
              onExit: ({ editor, range: { from } }) => {
                unmount?.();
                list?.destroy();
                list = null;
                // Once this change is over. One undo then takes the "/" and its line back together.
                if (added.delete(editor))
                  queueMicrotask(() => {
                    const { tr, doc } = editor.state;
                    if (editor.isDestroyed || doc.textBetween(from, Math.min(from + 1, doc.content.size)) !== '/')
                      return;
                    editor.view.dispatch(tr.delete(from, from + 1).setMeta('appendedTransaction', tr));
                  });
              },
            };
          },
        }),
      ];
    },
  });

/** Gives the keyboard back to the text, then changes blocks: the menu must not disappear with the focus inside. */
function act(editor: Editor, range: Range | null, change: (tr: Transaction, range: Range) => boolean) {
  editor.view.focus();
  const { tr } = editor.state;
  if (range && change(tr, range) && tr.docChanged) editor.view.dispatch(tr.scrollIntoView());
}

const ACTIONS = { up: (tr, r) => step(tr, r, -1), down: (tr, r) => step(tr, r, 1), duplicate, remove } satisfies Record<
  string,
  (tr: Transaction, r: Range) => boolean
>;

/** The shortcuts of Notion. Those that move blocks are always handled: at the edge of the page, they must not select its text or bookmark it. */
export const blockKeys = Extension.create({
  name: 'blockKeys',
  addKeyboardShortcuts() {
    const run = (action: keyof typeof ACTIONS) => () => (
      act(this.editor, blocksAt(this.editor.state.selection), ACTIONS[action]), true
    );
    return {
      'Mod-Shift-ArrowUp': run('up'),
      'Mod-Shift-ArrowDown': run('down'),
      'Mod-d': run('duplicate'),
      // At the start of a heading or of code, the block becomes text before it joins the one above.
      Backspace: () => {
        const { empty, $from } = this.editor.state.selection;
        const styled = ['heading', 'codeBlock'].includes($from.parent.type.name);
        if (!empty || !styled || $from.parentOffset || $from.depth > 1) return false;
        return this.editor.commands.command(({ tr }) => turnInto(tr, blocksAt(tr.selection)!, 'text'));
      },
    };
  },
});

/** A phone has no such keys. */
const keys = (k: string) => (
  <span className="pointer-coarse:hidden">
    {MOD}
    {k}
  </span>
);

/** What can be done with blocks. `flat` shows the kinds at once instead of in a second menu. */
export function BlockItems({ editor, range, flat }: { editor: Editor; range: Range; flat?: boolean }) {
  const t = useT('problem');
  const c = useT('common');
  const { doc } = editor.state;
  const run = (change: (tr: Transaction, r: Range) => boolean) => () => act(editor, range, change);
  const can = (action: keyof typeof ACTIONS) => ACTIONS[action](editor.state.tr, range);
  const now = kindOf(doc, range);
  const kinds = BLOCKS.map(({ id, icon: I }) =>
    id === 'divider' ? null : (
      <MenuItem
        key={id}
        icon={<I size={16} weight="bold" />}
        checked={id === now}
        onSelect={run((tr, r) => turnInto(tr, r, id))}
      >
        {t(`blocks.${id}.name`)}
      </MenuItem>
    ),
  );
  return (
    <>
      {canTurn(doc, range) &&
        (flat ? (
          <>
            <MenuLabel>{t('block.turnInto')}</MenuLabel>
            {kinds}
            <MenuSeparator />
          </>
        ) : (
          <SubMenu icon={<ArrowsClockwiseIcon size={16} weight="bold" />} label={t('block.turnInto')}>
            {kinds}
          </SubMenu>
        ))}
      <MenuItem icon={<CopyIcon size={16} weight="fill" />} hint={keys('D')} onSelect={run(ACTIONS.duplicate)}>
        {t('block.duplicate')}
      </MenuItem>
      <MenuItem
        icon={<ArrowUpIcon size={16} weight="bold" />}
        hint={keys('⇧↑')}
        disabled={!can('up')}
        onSelect={run(ACTIONS.up)}
      >
        {t('block.up')}
      </MenuItem>
      <MenuItem
        icon={<ArrowDownIcon size={16} weight="bold" />}
        hint={keys('⇧↓')}
        disabled={!can('down')}
        onSelect={run(ACTIONS.down)}
      >
        {t('block.down')}
      </MenuItem>
      <MenuSeparator />
      <MenuItem danger icon={<TrashIcon size={16} weight="fill" />} onSelect={run(ACTIONS.remove)}>
        {c('delete')}
      </MenuItem>
    </>
  );
}
