'use client';

import { ArrowSquareOutIcon, CodeIcon, LinkBreakIcon, LinkIcon, TextBIcon, TextItalicIcon, TextStrikethroughIcon } from '@phosphor-icons/react';
import { type Editor, useEditorState } from '@tiptap/react';
import { BubbleMenu, type BubbleMenuProps } from '@tiptap/react/menus';
import type { Selection } from '@tiptap/pm/state';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, IconButton, Input } from '@/components/ui/controls';

const toHref = (raw: string) => {
  const v = raw.trim();
  if (!v || /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('/')) return v;
  return /^[^\s/@]+@[^\s/@]+$/.test(v) ? `mailto:${v}` : `https://${v}`;
};

const MENU = 'mise-en-forme';

/** Mise en forme de la sélection, et adresse du lien quand le curseur est dessus. */
export function Toolbar({ editor }: { editor: Editor }) {
  const [linking, setLinking] = useState(false);
  // Change à chaque fermeture : le champ repart de l'adresse du lien, jamais d'une saisie abandonnée.
  const [round, setRound] = useState(0);
  // Échap ferme le champ d'un lien tant que le curseur ne bouge pas.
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
    }),
  });
  const shouldShow = useCallback<NonNullable<BubbleMenuProps['shouldShow']>>(({ editor: e, element, view, state, from, to }) => {
    if (dismissed.current?.eq(state.selection)) return false;
    dismissed.current = null;
    return (
      (view.hasFocus() || element.contains(document.activeElement)) &&
      (e.isActive('link') || (!e.isActive('codeBlock') && state.doc.textBetween(from, to, ' ').trim() !== ''))
    );
  }, []);
  const options = useMemo<BubbleMenuProps['options']>(
    () => ({ placement: 'top', offset: 8, flip: { padding: 8 }, shift: { padding: 8 }, onHide: () => (setLinking(false), setRound((n) => n + 1)) }),
    [],
  );

  /** Tiptap ignore le premier départ qui suit un clic dans la barre, et ceux du champ de lien : on ferme nous-mêmes. */
  const leave = useCallback((to: EventTarget | null) => {
    if (editor.isDestroyed || (to instanceof Element && (to.closest('[data-editor-menu]') || editor.view.dom.contains(to)))) return;
    editor.view.dispatch(editor.state.tr.setMeta(MENU, 'hide'));
  }, [editor]);
  useEffect(() => {
    const onBlur = ({ event }: { event: FocusEvent }) => leave(event.relatedTarget);
    editor.on('blur', onBlur);
    return () => void editor.off('blur', onBlur);
  }, [editor, leave]);

  return (
    <BubbleMenu
      // Posé par la ref : passé en prop, l'attribut disparaît du build de production (Tiptap 3.35, minification), et ouvrir le champ de lien fermait la barre.
      ref={(el) => void el?.setAttribute('data-editor-menu', '')}
      pluginKey={MENU}
      editor={editor}
      shouldShow={shouldShow}
      options={options}
      updateDelay={120}
      className="z-40"
    >
      <div
        // Un bouton ne prend pas le focus au clic : la sélection reste visible, le champ de lien aussi.
        onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}
        // Changer d'onglet pour copier une adresse garde le champ ouvert : il reste l'élément actif.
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
          <div role="toolbar" aria-label="Mise en forme" className="flex animate-fade gap-0.5 rounded-lg bg-paper p-1 shadow-pop pointer-coarse:gap-0 pointer-coarse:*:size-10!">
            <IconButton label="Gras" keys="⌘B" side="top" active={on.bold} onClick={() => editor.chain().focus().toggleBold().run()}><TextBIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Italique" keys="⌘I" side="top" active={on.italic} onClick={() => editor.chain().focus().toggleItalic().run()}><TextItalicIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Barré" keys="⌘⇧S" side="top" active={on.strike} onClick={() => editor.chain().focus().toggleStrike().run()}><TextStrikethroughIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Code" keys="⌘E" side="top" active={on.code} onClick={() => editor.chain().focus().toggleCode().run()}><CodeIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Lien" side="top" active={!!on.href} onClick={() => setLinking(true)}><LinkIcon size={16} weight="bold" /></IconButton>
          </div>
        )}
      </div>
    </BubbleMenu>
  );
}

function LinkForm({ editor, href, autoFocus, onDone, onEscape }: { editor: Editor; href: string; autoFocus: boolean; onDone: () => void; onEscape: () => void }) {
  const [refused, setRefused] = useState(false);
  const link = () => editor.chain().focus().extendMarkRange('link');

  return (
    <form
      className="w-[340px] max-w-[calc(100vw-24px)] animate-fade rounded-lg bg-paper p-1 shadow-pop"
      onSubmit={(e) => {
        e.preventDefault();
        const next = toHref(String(new FormData(e.currentTarget).get('href')));
        // Vérifiée avant de toucher au texte : un refus laisse le champ et la sélection en place.
        if (next && !editor.can().setLink({ href: next })) return setRefused(true);
        if (next) link().setLink({ href: next }).run();
        else link().unsetLink().run();
        onDone();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        onEscape();
      }}
    >
      <div className="flex items-center gap-1 pointer-coarse:*:h-10! pointer-coarse:[&>button]:min-w-10">
        <Input name="href" aria-label="Adresse du lien" placeholder="Collez une adresse" defaultValue={href} autoFocus={autoFocus} aria-invalid={refused || undefined} onChange={() => setRefused(false)} className="h-7 min-w-0 flex-1" />
        <Button type="submit" size="sm" variant="primary">Appliquer</Button>
        {href && (
          <>
            <IconButton label="Ouvrir le lien" side="top" onClick={() => window.open(href, '_blank', 'noopener,noreferrer')}>
              <ArrowSquareOutIcon size={16} weight="bold" />
            </IconButton>
            <IconButton label="Retirer le lien" side="top" onClick={() => (link().unsetLink().run(), onDone())}>
              <LinkBreakIcon size={16} weight="bold" />
            </IconButton>
          </>
        )}
      </div>
      {refused && <p role="alert" className="px-1.5 pt-1 pb-0.5 text-[13px] text-red">Cette adresse n’est pas acceptée.</p>}
    </form>
  );
}
