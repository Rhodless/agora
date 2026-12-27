'use client';

import { ArrowSquareOutIcon, CodeIcon, LinkBreakIcon, LinkIcon, TextBIcon, TextItalicIcon, TextStrikethroughIcon } from '@phosphor-icons/react';
import { type Editor, useEditorState } from '@tiptap/react';
import { BubbleMenu, type BubbleMenuProps } from '@tiptap/react/menus';
import { useMemo, useState } from 'react';
import { Button, IconButton, Input } from '@/components/ui/controls';

const shouldShow: BubbleMenuProps['shouldShow'] = ({ editor, element, view, state, from, to }) =>
  (view.hasFocus() || element.contains(document.activeElement)) &&
  (editor.isActive('link') || (!editor.isActive('codeBlock') && state.doc.textBetween(from, to, ' ').trim() !== ''));

const toHref = (raw: string) => {
  const v = raw.trim();
  if (!v || /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('/')) return v;
  return /^[^\s/@]+@[^\s/@]+$/.test(v) ? `mailto:${v}` : `https://${v}`;
};

/** Mise en forme de la sélection, et adresse du lien quand le curseur est dessus. */
export function Toolbar({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const on = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      href: (e.getAttributes('link').href as string | undefined) ?? '',
      caret: e.state.selection.empty,
    }),
  });
  const options = useMemo<BubbleMenuProps['options']>(
    () => ({ placement: 'top', offset: 8, flip: { padding: 8 }, shift: { padding: 8 }, onHide: () => (setLinking(false), setInvalid(false)) }),
    [],
  );
  const link = () => editor.chain().focus().extendMarkRange('link');

  return (
    <BubbleMenu editor={editor} shouldShow={shouldShow} options={options} updateDelay={120} className="z-40" data-editor-menu="">
      {linking || on.caret ? (
        <form
          key={on.href}
          className="flex w-[340px] max-w-[calc(100vw-24px)] animate-fade items-center gap-1 rounded-lg bg-paper p-1 shadow-pop"
          onSubmit={(e) => {
            e.preventDefault();
            const href = toHref(String(new FormData(e.currentTarget).get('href')));
            const ok = href ? link().setLink({ href }).run() : link().unsetLink().run();
            setInvalid(!ok);
            if (ok) setLinking(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            setLinking(false);
            editor.commands.focus();
          }}
        >
          <Input name="href" aria-label="Adresse du lien" placeholder="Collez une adresse" defaultValue={on.href} autoFocus={linking} aria-invalid={invalid || undefined} className="h-7 min-w-0 flex-1" />
          <Button type="submit" size="sm" variant="primary">Appliquer</Button>
          {on.href && (
            <>
              <IconButton label="Ouvrir le lien" side="top" onClick={() => window.open(on.href, '_blank', 'noopener,noreferrer')}>
                <ArrowSquareOutIcon size={16} weight="bold" />
              </IconButton>
              <IconButton label="Retirer le lien" side="top" onClick={() => (link().unsetLink().run(), setLinking(false))}>
                <LinkBreakIcon size={16} weight="bold" />
              </IconButton>
            </>
          )}
        </form>
      ) : (
        // Le bouton ne prend pas le focus : la sélection reste visible.
        <div role="toolbar" aria-label="Mise en forme" className="flex animate-fade gap-0.5 rounded-lg bg-paper p-1 shadow-pop" onMouseDown={(e) => e.preventDefault()}>
          <IconButton label="Gras" keys="⌘B" side="top" active={on.bold} onClick={() => editor.chain().focus().toggleBold().run()}><TextBIcon size={16} weight="bold" /></IconButton>
          <IconButton label="Italique" keys="⌘I" side="top" active={on.italic} onClick={() => editor.chain().focus().toggleItalic().run()}><TextItalicIcon size={16} weight="bold" /></IconButton>
          <IconButton label="Barré" keys="⌘⇧S" side="top" active={on.strike} onClick={() => editor.chain().focus().toggleStrike().run()}><TextStrikethroughIcon size={16} weight="bold" /></IconButton>
          <IconButton label="Code" keys="⌘E" side="top" active={on.code} onClick={() => editor.chain().focus().toggleCode().run()}><CodeIcon size={16} weight="bold" /></IconButton>
          <IconButton label="Lien" side="top" active={!!on.href} onClick={() => setLinking(true)}><LinkIcon size={16} weight="bold" /></IconButton>
        </div>
      )}
    </BubbleMenu>
  );
}
