'use client';

import {
  ArrowSquareOutIcon,
  CaretDownIcon,
  CodeIcon,
  LinkBreakIcon,
  LinkIcon,
  TextBIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
} from '@phosphor-icons/react';
import type { Selection } from '@tiptap/pm/state';
import { type Editor, useEditorState } from '@tiptap/react';
import { BubbleMenu, type BubbleMenuProps } from '@tiptap/react/menus';
import { DropdownMenu } from 'radix-ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton, Input } from '@/components/ui/controls';
import { MENU } from '@/components/ui/overlay';
import { toHref } from '@/lib/href';
import { useT } from '@/lib/i18n';
import { isComposing, MOD } from '@/lib/platform';
import { BlockItems } from './blocks';
import { blocksAt, kindOf } from './blocks-move';

/** Its plugin: "show" and "hide" are sent to it in a transaction. */
export const FORMATTING = 'formatting';

/** Formatting of the selection, and address of the link when the cursor is on it. */
export function FormatToolbar({ editor }: { editor: Editor }) {
  const t = useT('problem');
  const [linking, setLinking] = useState(false);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  const mount = useCallback((el: HTMLElement | null) => {
    el?.setAttribute('data-editor-menu', '');
    setBar(el);
  }, []);
  // Changes at each closing: the field starts again from the address of the link, never from an abandoned text.
  const [round, setRound] = useState(0);
  // Escape closes the field of a link until the cursor moves.
  const dismissed = useRef<Selection | null>(null);
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      href: (e.getAttributes('link').href as string | undefined) ?? '',
      caret: e.state.selection.empty,
      range: blocksAt(e.state.selection),
    }),
  });
  const kind = on.range && kindOf(editor.state.doc, on.range);
  const shouldShow = useCallback<NonNullable<BubbleMenuProps['shouldShow']>>(
    ({ editor: e, element, view, state, from, to }) => {
      if (dismissed.current?.eq(state.selection)) return false;
      dismissed.current = null;
      return (
        (view.hasFocus() || element.contains(document.activeElement)) &&
        (e.isActive('link') || (!e.isActive('codeBlock') && state.doc.textBetween(from, to, ' ').trim() !== ''))
      );
    },
    [],
  );
  const options = useMemo<BubbleMenuProps['options']>(
    () => ({
      placement: 'top-start',
      offset: 8,
      flip: { padding: 8 },
      shift: { padding: 8 },
      onHide: () => (setLinking(false), setRound((n) => n + 1)),
    }),
    [],
  );

  /** Tiptap ignores the first blur after a click in the bar, and those of the link field: we close it ourselves. */
  const leave = useCallback(
    (to: EventTarget | null) => {
      if (
        editor.isDestroyed ||
        (to instanceof Element && (to.closest('[data-editor-menu]') || editor.view.dom.contains(to)))
      )
        return;
      editor.view.dispatch(editor.state.tr.setMeta(FORMATTING, 'hide'));
    },
    [editor],
  );
  useEffect(() => {
    const onBlur = ({ event }: { event: FocusEvent }) => leave(event.relatedTarget);
    editor.on('blur', onBlur);
    return () => void editor.off('blur', onBlur);
  }, [editor, leave]);
  useEffect(() => {
    // Without a selection, or in code where there are no links, ⌘K stays the search.
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key.toLowerCase() !== 'k' ||
        !(e.metaKey || e.ctrlKey) ||
        e.shiftKey ||
        e.altKey ||
        editor.state.selection.empty ||
        editor.isActive('codeBlock')
      )
        return;
      e.preventDefault();
      // The bar may still be waiting for the end of the selection.
      editor.view.dispatch(editor.state.tr.setMeta(FORMATTING, 'show'));
      setLinking(true);
    };
    const { dom } = editor.view;
    dom.addEventListener('keydown', onKey);
    return () => dom.removeEventListener('keydown', onKey);
  }, [editor]);

  return (
    <BubbleMenu
      // Set by the ref: passed as a prop, the attribute vanishes from the production build (Tiptap 3.35, minification),
      // and opening the link field closed the bar.
      ref={mount}
      pluginKey={FORMATTING}
      editor={editor}
      shouldShow={shouldShow}
      options={options}
      updateDelay={120}
      className="z-40"
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: only hears what its buttons receive. */}
      <div
        // A button does not take the focus on click: the selection stays visible, and so does the link field.
        onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}
        // Switching tabs to copy an address keeps the field open: it is still the active element.
        onBlur={(e) => document.activeElement === e.target || leave(e.relatedTarget)}
      >
        {linking || on.caret ? (
          <LinkForm
            key={`${round} ${on.href}`}
            editor={editor}
            href={on.href}
            autoFocus={linking}
            onDone={() => setLinking(false)}
            onEscape={() => {
              if (on.caret) dismissed.current = editor.state.selection;
              setLinking(false);
              editor.commands.focus();
            }}
          />
        ) : (
          <div
            role="toolbar"
            aria-label={t('format.label')}
            className="flex animate-fade gap-0.5 rounded-lg bg-paper p-1 shadow-pop pointer-coarse:gap-0 pointer-coarse:*:h-10! pointer-coarse:*:min-w-10"
          >
            {on.range && (
              <DropdownMenu.Root modal={false}>
                <DropdownMenu.Trigger asChild>
                  <Button size="sm" variant="ghost" aria-label={t('block.actions')} className="px-2 text-soft">
                    {kind ? t(`blocks.${kind}.name`) : t('block.mixed')} <CaretDownIcon size={12} weight="bold" />
                  </Button>
                </DropdownMenu.Trigger>
                {/* Inside the bar, which closes when the focus leaves it. */}
                <DropdownMenu.Portal container={bar}>
                  <DropdownMenu.Content
                    align="start"
                    sideOffset={8}
                    collisionPadding={10}
                    collisionBoundary={editor.view.dom.closest('section')}
                    onCloseAutoFocus={(e) => (e.preventDefault(), editor.view.focus())}
                    className={MENU}
                  >
                    <BlockItems editor={editor} range={on.range} flat />
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            )}
            <IconButton
              label={t('format.bold')}
              keys={`${MOD}B`}
              side="top"
              active={on.bold}
              onClick={() => editor.chain().focus().toggleBold().run()}
            >
              <TextBIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('format.italic')}
              keys={`${MOD}I`}
              side="top"
              active={on.italic}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            >
              <TextItalicIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('format.strike')}
              keys={`${MOD}⇧S`}
              side="top"
              active={on.strike}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <TextStrikethroughIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('format.code')}
              keys={`${MOD}E`}
              side="top"
              active={on.code}
              onClick={() => editor.chain().focus().toggleCode().run()}
            >
              <CodeIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('format.link')}
              keys={`${MOD}K`}
              side="top"
              active={!!on.href}
              onClick={() => setLinking(true)}
            >
              <LinkIcon size={16} weight="bold" />
            </IconButton>
          </div>
        )}
      </div>
    </BubbleMenu>
  );
}

function LinkForm({
  editor,
  href,
  autoFocus,
  onDone,
  onEscape,
}: {
  editor: Editor;
  href: string;
  autoFocus: boolean;
  onDone: () => void;
  onEscape: () => void;
}) {
  const t = useT('problem');
  const [refused, setRefused] = useState(false);
  const link = () => editor.chain().focus().extendMarkRange('link');

  return (
    <form
      className="w-[340px] max-w-[calc(100vw-24px)] animate-fade rounded-lg bg-paper p-1 shadow-pop"
      onSubmit={(e) => {
        e.preventDefault();
        const next = toHref(String(new FormData(e.currentTarget).get('href')));
        // Checked before touching the text: a refusal leaves the field and the selection in place.
        if (next && !editor.can().setLink({ href: next })) return setRefused(true);
        if (next) link().setLink({ href: next }).run();
        else link().unsetLink().run();
        onDone();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || isComposing(e)) return;
        e.preventDefault();
        onEscape();
      }}
    >
      <div className="flex items-center gap-1 pointer-coarse:*:h-10! pointer-coarse:[&>button]:min-w-10">
        <Input
          name="href"
          aria-label={t('format.address')}
          placeholder={t('format.addressPlaceholder')}
          defaultValue={href}
          autoFocus={autoFocus}
          aria-invalid={refused || undefined}
          onChange={() => setRefused(false)}
          className="h-7 min-w-0 flex-1"
        />
        <Button type="submit" size="sm" variant="primary">
          {t('format.apply')}
        </Button>
        {href && (
          <>
            <IconButton
              label={t('format.openLink')}
              side="top"
              onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}
            >
              <ArrowSquareOutIcon size={16} weight="bold" />
            </IconButton>
            <IconButton label={t('format.removeLink')} side="top" onClick={() => (link().unsetLink().run(), onDone())}>
              <LinkBreakIcon size={16} weight="bold" />
            </IconButton>
          </>
        )}
      </div>
      {refused && (
        <p role="alert" className="px-1.5 pt-1 pb-0.5 text-[13px] text-red">
          {t('format.refused')}
        </p>
      )}
    </form>
  );
}
