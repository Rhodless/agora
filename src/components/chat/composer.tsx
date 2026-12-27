'use client';

import {
  AtIcon, CodeBlockIcon, CodeIcon, LinkSimpleIcon, ListBulletsIcon, ListNumbersIcon, PaperPlaneRightIcon, SmileyStickerIcon, TextBIcon, TextItalicIcon,
} from '@phosphor-icons/react';
import { Mention } from '@tiptap/extension-mention';
import { Placeholder } from '@tiptap/extensions';
import { Fragment, Slice } from '@tiptap/pm/model';
import { PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { type Editor, EditorContent, type JSONContent, useEditor, useEditorState } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { exitSuggestion } from '@tiptap/suggestion';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { sendTyping } from '@/components/shell/stream';
import { Button, IconButton, Input } from '@/components/ui/controls';
import { Popover } from '@/components/ui/overlay';
import { useAgents, useDirectory, useEditMessage, useMe, useSendMessage, useSettings } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { mentionedAgents } from '@/lib/mentions';
import type { Message } from '@/lib/types';
import { EmojiPicker } from './emoji-picker';
import { MentionList, type MentionListHandle } from './mention-list';
import { fromMarkdown, toMarkdown } from './serialize';

interface ComposerProps {
  problemId: string;
  threadId: string | null;
  placeholder: string;
  autoFocus?: boolean;
  onSent?: () => void;
  /** Échap dans le champ, liste de mentions fermée. ProseMirror garde cette touche pour lui : la page ne la voit pas. */
  onEscape?: () => void;
  edit?: { message: Message; onDone: () => void };
}

/** Un champ par lieu : changer de problème ou de fil remonte le composant et retrouve son brouillon. */
export const Composer = (p: ComposerProps) => <Field key={p.edit?.message.id ?? `${p.problemId}:${p.threadId}`} {...p} />;

/* ---------- Brouillon ---------- */

const draftKey = (problemId: string, threadId: string | null) => `agora:brouillon:${problemId}:${threadId ?? ''}`;
function readDraft(key: string): JSONContent | null {
  if (typeof window === 'undefined') return null;
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
function writeDraft(key: string, doc: JSONContent) {
  if (toMarkdown(doc)) sessionStorage.setItem(key, JSON.stringify(doc));
  else sessionStorage.removeItem(key);
}

/* ---------- Saisie ---------- */

const MENTION_KEY = new PluginKey('mention');

/** Colle du texte brut, une ligne par paragraphe. Une copie venue d'un champ d'Agora garde ses mentions. */
function pastePlain(view: EditorView, e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const { selection, schema, storedMarks, tr } = view.state;
  if (!text || e.clipboardData!.getData('text/html').includes('data-pm-slice') || selection.$from.parent.type.spec.code) return false;
  // Une adresse collée sur du texte sélectionné : l'extension Link en fait un lien.
  if (!selection.empty && /^https?:\/\/\S+$/.test(text)) return false;
  const marks = storedMarks ?? selection.$from.marks();
  const lines = text.split('\n').map((l) => schema.nodes.paragraph.create(null, l ? schema.text(l, marks) : null));
  view.dispatch(tr.replaceSelection(new Slice(Fragment.from(lines), 1, 1)).scrollIntoView());
  return true;
}

function Field({ problemId, threadId, placeholder, autoFocus, onSent, onEscape, edit }: ComposerProps) {
  const { name } = useDirectory();
  const { data: me } = useMe();
  const send = useSendMessage(problemId, threadId);
  const save = useEditMessage();
  const draft = draftKey(problemId, threadId);
  const [content] = useState(() => (edit ? fromMarkdown(edit.message.text, name) : readDraft(draft)));

  const [mention, setMention] = useState<{ query: string; command: (item: { id: string; label: string }) => void } | null>(null);
  const list = useRef<MentionListHandle>(null);

  // Les extensions sont créées une fois : elles lisent ici les valeurs du dernier rendu.
  const live = useRef({ placeholder, me: me?.id, submit: () => {}, cancel: edit?.onDone ?? onEscape, mentioning: false });

  const [extensions] = useState(() => [
    StarterKit.configure({
      heading: false, blockquote: false, horizontalRule: false, strike: false, underline: false, hardBreak: false, trailingNode: false, dropcursor: false, gapcursor: false,
      link: { openOnClick: false, defaultProtocol: 'https', shouldAutoLink: (url) => /^https?:\/\//i.test(url) },
    }),
    Placeholder.configure({ placeholder: () => live.current.placeholder }),
    Mention.configure({
      deleteTriggerWithBackspace: true,
      renderHTML: ({ options, node }) => ['span', { ...options.HTMLAttributes, class: cn('mention', node.attrs.id === live.current.me && 'mention-me') }, `@${node.attrs.label ?? node.attrs.id}`],
      suggestion: {
        pluginKey: MENTION_KEY,
        allowSpaces: true,
        allowedPrefixes: [' ', '\u00a0', '(', '"', '«', "'", '’', '/', ',', ':'],
        decorationClass: 'text-blue-ink',
        allow: ({ state, range }) => {
          const { parent } = state.doc.resolve(range.from);
          return !parent.type.spec.code && !state.doc.rangeHasMark(range.from, range.to, state.schema.marks.code);
        },
        render: () => ({
          onStart: (s) => setMention({ query: s.query, command: s.command }),
          onUpdate: (s) => setMention({ query: s.query, command: s.command }),
          onExit: () => setMention(null),
        }),
      },
    }),
  ]);

  const [editorProps] = useState(() => ({
    attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': placeholder, class: 'px-3 pt-2.5 pb-1.5 outline-none' },
    handlePaste: pastePlain,
    handleKeyDown: (_: EditorView, e: KeyboardEvent) => onKey(e),
  }));

  const editor = useEditor({
    extensions,
    editorProps,
    content,
    immediatelyRender: false,
    enablePasteRules: false,
    autofocus: autoFocus ? 'end' : false,
    onUpdate: ({ editor: e }) => {
      if (edit) return;
      writeDraft(draft, e.getJSON());
      if (!e.isEmpty) sendTyping(problemId, threadId);
    },
    onBlur: () => setMention(null),
  });
  const instance = useRef(editor);

  const submit = () => {
    if (!editor) return;
    const doc = editor.getJSON();
    const text = toMarkdown(doc);
    if (!text) return void editor.commands.focus();
    if (edit) {
      if (save.isPending) return;
      if (text === edit.message.text) return edit.onDone();
      return save.mutate({ id: edit.message.id, text }, { onSuccess: edit.onDone });
    }
    // Vidé avant l'appel : une seconde frappe sur Entrée n'a plus rien à envoyer.
    editor.commands.clearContent(true);
    send.mutateAsync({ text }).catch(() => {
      // Le texte revient, devant ce qui a pu être tapé depuis, même si l'on a changé de page.
      const now = editor.isDestroyed ? readDraft(draft) : editor.getJSON();
      const back = { type: 'doc', content: [...(doc.content ?? []), ...(now && toMarkdown(now) ? (now.content ?? []) : [])] };
      if (editor.isDestroyed) writeDraft(draft, back);
      else editor.commands.setContent(back, { emitUpdate: true });
    });
    onSent?.();
  };

  useEffect(() => {
    live.current = { placeholder, me: me?.id, submit, cancel: edit?.onDone ?? onEscape, mentioning: !!mention };
    instance.current = editor;
  });

  function onKey(e: KeyboardEvent): boolean {
    const ed = instance.current;
    // Une composition (accent mort, clavier asiatique) valide son texte avec Entrée : ce n'est pas un envoi.
    if (!ed || e.isComposing || e.keyCode === 229) return false;
    const mod = e.metaKey || e.ctrlKey;
    if (!mod && !e.shiftKey && list.current?.onKey(e.key)) return true;
    if (e.key === 'Escape' && live.current.cancel && !live.current.mentioning) return live.current.cancel(), true;
    if (e.key !== 'Enter') return false;
    if (mod) return live.current.submit(), true;
    // « ``` » puis Entrée ouvre un bloc de code.
    if (/^(```|~~~)[a-z]*$/.test(ed.state.selection.$from.parent.textContent)) return false;
    // Sans Maj au clavier, un écran tactile garde Entrée pour la ligne suivante et envoie par le bouton.
    if (e.shiftKey || matchMedia('(pointer: coarse)').matches) {
      if (!e.shiftKey && ed.isActive('listItem')) return false;
      return ed.commands.first(({ commands }) => [() => commands.newlineInCode(), () => commands.splitBlock()]);
    }
    if (ed.isActive('codeBlock') || ed.isActive('listItem')) return false;
    live.current.submit();
    return true;
  }

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return null;
      const mentions: string[] = [];
      e.state.doc.descendants((n) => void (n.type.name === 'mention' && mentions.push(`<@${n.attrs.id}>`)));
      return {
        filled: mentions.length > 0 || !!e.state.doc.textContent.trim(),
        mentions: mentions.join(''),
        bold: e.isActive('bold'),
        italic: e.isActive('italic'),
        code: e.isActive('code'),
        block: e.isActive('codeBlock'),
        bullets: e.isActive('bulletList'),
        numbers: e.isActive('orderedList'),
        link: e.isActive('link'),
      };
    },
  });
  const filled = !!state?.filled;

  const insert = (text: string) => {
    if (!editor) return;
    // Focus immédiat : le menu qui se ferme ne le rend alors pas à son bouton.
    editor.view.focus();
    editor.chain().focus().command(({ tr }) => !!tr.insertText(text)).run();
  };
  const openMentions = () => {
    if (!editor || mention) return void editor?.commands.focus();
    const { $from } = editor.state.selection;
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc').at(-1);
    insert(before && !/\s/.test(before) ? ' @' : '@');
  };

  return (
    <div>
      <MentionList
        ref={list}
        query={mention?.query ?? null}
        dom={editor?.view.dom}
        onPick={(item) => mention?.command({ id: item.id, label: item.label })}
        onClose={() => editor && exitSuggestion(editor.view, MENTION_KEY)}
      >
        <div className="rounded-lg border border-line-strong bg-paper transition-colors duration-100 focus-within:border-blue">
          <EditorContent
            editor={editor}
            className="prose max-h-[40vh] min-h-[38px] overflow-y-auto text-[15px] leading-[22px] pointer-coarse:text-base [&_p]:m-0 [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:float-left [&_p.is-editor-empty:first-child]:before:h-0 [&_p.is-editor-empty:first-child]:before:text-faint [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]"
          />
          <div
            role="toolbar"
            aria-label="Mise en forme"
            // Le curseur reste dans le texte. Les champs des menus, rendus ailleurs dans la page, gardent leur clic.
            onMouseDown={(e) => e.currentTarget.contains(e.target as Node) && e.preventDefault()}
            // Au doigt : 40 px par bouton, resserrés en largeur quand les dix ne tiennent pas sur la ligne.
            className="flex items-center gap-0.5 px-1.5 pb-1.5 pointer-coarse:gap-0 pointer-coarse:*:size-10! pointer-coarse:*:min-w-0 pointer-coarse:*:shrink"
          >
            <IconButton label="Gras" keys="⌘B" side="top" active={!!state?.bold} onClick={() => editor?.chain().focus().toggleBold().run()}><TextBIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Italique" keys="⌘I" side="top" active={!!state?.italic} onClick={() => editor?.chain().focus().toggleItalic().run()}><TextItalicIcon size={16} weight="bold" /></IconButton>
            <LinkButton editor={editor} active={!!state?.link} />
            <IconButton label="Liste à puces" keys="⌘⇧8" side="top" active={!!state?.bullets} onClick={() => editor?.chain().focus().toggleBulletList().run()}><ListBulletsIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Liste numérotée" keys="⌘⇧7" side="top" active={!!state?.numbers} onClick={() => editor?.chain().focus().toggleOrderedList().run()}><ListNumbersIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Code" keys="⌘E" side="top" active={!!state?.code} onClick={() => editor?.chain().focus().toggleCode().run()}><CodeIcon size={16} weight="bold" /></IconButton>
            <IconButton label="Bloc de code" side="top" active={!!state?.block} onClick={() => editor?.chain().focus().toggleCodeBlock().run()}><CodeBlockIcon size={16} weight="fill" /></IconButton>
            <EmojiPicker onPick={insert}>
              <IconButton label="Emoji" side="top"><SmileyStickerIcon size={16} weight="fill" /></IconButton>
            </EmojiPicker>
            <IconButton label="Mentionner" side="top" onClick={openMentions}><AtIcon size={16} weight="bold" /></IconButton>
            {!edit && (
              <IconButton
                label={filled ? 'Envoyer' : 'Écrivez un message pour l’envoyer'}
                keys={filled ? 'Entrée' : undefined}
                side="top"
                aria-disabled={!filled}
                onClick={submit}
                className={cn('ml-auto pointer-coarse:shrink-0!', filled ? 'bg-blue text-white hover:bg-blue-hover hover:text-white active:bg-blue-hover' : 'text-faint')}
              >
                <PaperPlaneRightIcon size={16} weight="fill" />
              </IconButton>
            )}
          </div>
        </div>
      </MentionList>
      {edit ? (
        <div className="mt-1.5 flex items-center justify-end gap-2">
          {editor && !filled && <span className="mr-auto text-[13px] text-soft">Un message ne peut pas être vide.</span>}
          <Button size="sm" onClick={edit.onDone}>Annuler</Button>
          <Button size="sm" variant="primary" loading={save.isPending} disabled={!filled} onClick={submit}>Enregistrer</Button>
        </div>
      ) : (
        <Hint mentions={state?.mentions ?? ''} inThread={!!threadId} />
      )}
    </div>
  );
}

/* ---------- Aide sous le champ ---------- */

const names = new Intl.ListFormat('fr', { type: 'conjunction' });

/** Dit ce que l'envoi va déclencher quand le brouillon mentionne des agents. */
function Hint({ mentions, inThread }: { mentions: string; inThread: boolean }) {
  const { data: agents = [] } = useAgents();
  const { data: settings } = useSettings();
  const ids = mentionedAgents(mentions, agents.filter((a) => a.enabled).map((a) => a.id));
  const called = ids.map((id) => agents.find((a) => a.id === id)!.name);
  const rounds = settings?.debateRounds;
  let text: ReactNode = null;
  if (called.length === 1) text = `${called[0]} répondra ici.`;
  else if (called.length > 1) {
    text = `Débat ${rounds ? `en ${rounds} tour${rounds > 1 ? 's' : ''} ` : ''}entre ${names.format(called)}. ${inThread ? 'Les échanges et le consensus arrivent dans ce fil.' : 'Le consensus arrive ici, les échanges dans un fil.'}`;
  }
  return (
    <div aria-live="polite">
      <AnimatePresence initial={false}>
        {text && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18, ease: [0.22, 0.8, 0.24, 1] }} className="overflow-hidden">
            <p className="px-1 pt-1.5 text-[13px] leading-[18px] text-soft">{text}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ---------- Lien ---------- */

function LinkButton({ editor, active }: { editor: Editor | null; active: boolean }) {
  const [open, setOpen] = useState(false);
  const [href, setHref] = useState('');
  const [error, setError] = useState(false);

  const onOpenChange = (o: boolean) => {
    if (o) {
      setHref(editor?.getAttributes('link').href ?? '');
      setError(false);
    }
    setOpen(o);
  };

  const apply = (e: FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const typed = href.trim();
    const url = /^(https?:\/\/|mailto:)/i.test(typed) ? typed : `https://${typed}`;
    if (!typed || /\s/.test(typed) || !URL.canParse(url)) return setError(true);
    editor.view.focus();
    if (editor.state.selection.empty && !active) {
      editor.chain().focus().insertContent([{ type: 'text', text: typed, marks: [{ type: 'link', attrs: { href: url } }] }, { type: 'text', text: ' ' }]).run();
    } else {
      // Le curseur sort du lien : la suite du texte n'en fait pas partie.
      editor.chain().focus().extendMarkRange('link').setLink({ href: url }).command(({ tr, commands }) => commands.setTextSelection(tr.selection.to)).unsetMark('link').run();
    }
    setOpen(false);
  };

  const remove = () => {
    editor?.view.focus();
    editor?.chain().focus().extendMarkRange('link').unsetLink().run();
    setOpen(false);
  };

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      side="top"
      className="w-72 p-2"
      trigger={<IconButton label="Lien" side="top" active={active}><LinkSimpleIcon size={16} weight="bold" /></IconButton>}
    >
      <form onSubmit={apply}>
        <Input aria-label="Adresse du lien" placeholder="Coller une adresse" inputMode="url" autoComplete="off" value={href} aria-invalid={error} onChange={(e) => (setHref(e.target.value), setError(false))} />
        {error && <p role="alert" className="mt-1 text-[13px] text-red">Cette adresse n’est pas valide.</p>}
        <div className="mt-2 flex justify-end gap-2">
          {active && <Button size="sm" onClick={remove}>Retirer le lien</Button>}
          <Button size="sm" variant="primary" type="submit">{active ? 'Modifier le lien' : 'Ajouter le lien'}</Button>
        </div>
      </form>
    </Popover>
  );
}
