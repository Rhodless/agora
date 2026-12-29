'use client';

import {
  AtIcon,
  CodeBlockIcon,
  CodeIcon,
  LinkSimpleIcon,
  ListBulletsIcon,
  ListNumbersIcon,
  PaperPlaneRightIcon,
  StopIcon,
  TextBIcon,
  TextItalicIcon,
} from '@phosphor-icons/react';
import { Mention } from '@tiptap/extension-mention';
import { Placeholder } from '@tiptap/extensions';
import { Fragment, Slice } from '@tiptap/pm/model';
import { PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { type Editor, EditorContent, type JSONContent, useEditor, useEditorState } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { exitSuggestion } from '@tiptap/suggestion';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Button, IconButton, Input } from '@/components/ui/controls';
import { Popover } from '@/components/ui/overlay';
import { useAgents, useGoAgain, useNames, useSettings, useStopDebate } from '@/lib/client/api';
import { cn } from '@/lib/cn';
import { isRunning } from '@/lib/debate';
import { toHref } from '@/lib/href';
import { useT } from '@/lib/i18n';
import { useKept } from '@/lib/storage';
import type { Question } from '@/lib/types';
import { ALL, MentionList, type MentionListHandle } from './mention-list';
import { toMarkdown } from './serialize';

/** A model that is mentioned is written `<@id>`, and all of them `<@agents>`. */
const MENTION = /<@([\w-]+)>/g;
const mentioned = (text: string) => [...new Set([...text.matchAll(MENTION)].map((m) => m[1]!))];

/** The end of the conversation: a fact or an objection, for all of them or for the ones it mentions. */
export function Composer({ question }: { question: Question }) {
  const t = useT('chat');
  const stop = useStopDebate();
  const last = question.debates.at(-1);
  if (question.deletedAt !== null) return null;
  if (!last || !isRunning(last)) return <Field key={question.id} question={question} />;
  return (
    <div className="mb-[26px] flex min-h-[78px] items-center gap-3 rounded-lg border border-line-strong bg-side px-4 py-2.5">
      <p className="min-w-0 flex-1 text-pretty text-soft">{t('leave')}</p>
      <Button loading={stop.isPending} onClick={() => stop.mutate(last)}>
        <StopIcon size={14} weight="fill" className="text-soft" />
        {t('stop')}
      </Button>
    </div>
  );
}

/** Written before a letter in a shortcut hint. */
const MOD = typeof navigator === 'undefined' || /Mac|iP(hone|ad|od)/.test(navigator.platform) ? '⌘' : 'Ctrl+';

/* ---------- Text field ---------- */

const MENTION_KEY = new PluginKey('mention');

/**
 * Right after a word, "@" belongs to an address. Chinese and Japanese put no space between words, so there it still
 * opens the list.
 */
const GLUED = /(?![\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}])[\p{L}\p{N}_.+-]$/u;

/** Pastes plain text, one line per paragraph. A copy from this field keeps its mentions. */
function pastePlain(view: EditorView, e: ClipboardEvent) {
  const text = e.clipboardData?.getData('text/plain').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  const { selection, schema, storedMarks, tr } = view.state;
  const { paragraph } = schema.nodes;
  if (
    !text ||
    !paragraph ||
    e.clipboardData!.getData('text/html').includes('data-pm-slice') ||
    selection.$from.parent.type.spec.code
  )
    return false;
  // An address pasted over selected text: the Link extension makes it a link.
  if (!selection.empty && /^https?:\/\/\S+$/.test(text)) return false;
  const marks = storedMarks ?? selection.$from.marks();
  const lines = text.split('\n').map((l) => paragraph.create(null, l ? schema.text(l, marks) : null));
  view.dispatch(tr.replaceSelection(new Slice(Fragment.from(lines), 1, 1)).scrollIntoView());
  return true;
}

function Field({ question }: { question: Question }) {
  const t = useT('chat');
  const placeholder = t('write');
  const again = useGoAgain(question);
  const [draft, setDraft] = useKept<JSONContent | null>(`again:${question.number}`, null);
  const [content] = useState(draft);

  const [mention, setMention] = useState<{
    query: string;
    command: (item: { id: string; label: string }) => void;
  } | null>(null);
  const list = useRef<MentionListHandle>(null);

  // Extensions are created once: they read the values of the last render here.
  const live = useRef({
    placeholder,
    submit: () => {},
  });

  const [extensions] = useState(() => [
    StarterKit.configure({
      heading: false,
      blockquote: false,
      horizontalRule: false,
      strike: false,
      underline: false,
      hardBreak: false,
      trailingNode: false,
      dropcursor: false,
      gapcursor: false,
      link: { openOnClick: false, defaultProtocol: 'https', shouldAutoLink: (url) => /^https?:\/\//i.test(url) },
    }),
    Placeholder.configure({ placeholder: () => live.current.placeholder }),
    Mention.configure({
      deleteTriggerWithBackspace: true,
      renderHTML: ({ options, node }) => [
        'span',
        { ...options.HTMLAttributes, class: 'mention' },
        `@${node.attrs.label ?? node.attrs.id}`,
      ],
      suggestion: {
        pluginKey: MENTION_KEY,
        allowSpaces: true,
        allowedPrefixes: null,
        decorationClass: 'text-blue-ink',
        // "@Tom can you look" is a sentence, not a mention in progress: it stops being one as soon as it finds nobody.
        shouldShow: ({ query }) => list.current?.finds(query) ?? true,
        allow: ({ state, range }) => {
          const { parent, parentOffset } = state.doc.resolve(range.from);
          const { code } = state.schema.marks;
          return (
            !GLUED.test(parent.textBetween(Math.max(0, parentOffset - 1), parentOffset)) &&
            !parent.type.spec.code &&
            !(code && state.doc.rangeHasMark(range.from, range.to, code))
          );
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
    attributes: () => ({
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': live.current.placeholder,
      class: 'px-3 pt-2.5 pb-1.5 outline-none',
    }),
    handlePaste: pastePlain,
    handleKeyDown: (_: EditorView, e: KeyboardEvent) => onKey(e),
  }));

  const editor = useEditor({
    extensions,
    editorProps,
    content,
    immediatelyRender: false,
    enablePasteRules: false,
    onUpdate: ({ editor: e }) => setDraft(e.isEmpty ? null : e.getJSON()),
    onBlur: () => setMention(null),
  });
  const instance = useRef(editor);

  const submit = () => {
    if (!editor || again.isPending) return;
    const whole = toMarkdown(editor.getJSON());
    const ids = mentioned(whole);
    const text = whole.replace(MENTION, '').trim();
    if (!text) return void editor.commands.focus();
    // Refused, the text stays: a toast has said why.
    again.mutate(
      { text, ...(ids.length > 0 && !ids.includes(ALL) && { agentIds: ids }) },
      { onSuccess: () => setDraft(null) },
    );
  };

  useEffect(() => {
    const renamed = live.current.placeholder !== placeholder;
    live.current = { placeholder, submit };
    instance.current = editor;
    // The language changed: the field only draws its words again when told to.
    if (renamed) editor?.setOptions();
  });

  function onKey(e: KeyboardEvent): boolean {
    const ed = instance.current;
    // A composition (dead key, Asian keyboard) confirms its text with Enter: this is not a send.
    if (!ed || e.isComposing || e.keyCode === 229) return false;
    const mod = e.metaKey || e.ctrlKey;
    if (!mod && !e.shiftKey && list.current?.onKey(e.key)) return true;
    if (e.key !== 'Enter') return false;
    if (mod) return (live.current.submit(), true);
    // "```" then Enter opens a code block.
    if (/^(```|~~~)[a-z]*$/.test(ed.state.selection.$from.parent.textContent)) return false;
    // Without a handy Shift, a touch screen keeps Enter for the next line and sends with the button.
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
    // Focus at once: the closing menu then does not give it back to its button.
    editor.view.focus();
    editor
      .chain()
      .focus()
      .command(({ tr }) => !!tr.insertText(text))
      .run();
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
            className="prose max-h-[40vh] min-h-[38px] overflow-y-auto text-[15px] leading-[22px] pointer-coarse:text-base [&_p]:m-0 [&_p.is-editor-empty:first-child]:before:pointer-events-none [&_p.is-editor-empty:first-child]:before:absolute [&_p.is-editor-empty:first-child]:before:inset-x-3 [&_p.is-editor-empty:first-child]:before:truncate [&_p.is-editor-empty:first-child]:before:text-faint [&_p.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]"
          />
          <div
            role="toolbar"
            aria-label={t('toolbar')}
            // The caret stays in the text. The fields of the menus, rendered elsewhere in the page, keep their click.
            onMouseDown={(e) => e.currentTarget.contains(e.target as Node) && e.preventDefault()}
            // Narrower when the ten do not fit on the line: on a phone, where each has 40 px, or in a window zoomed in.
            className="flex items-center gap-0.5 px-1.5 pb-1.5 *:min-w-0 *:shrink pointer-coarse:gap-0 pointer-coarse:*:size-10!"
          >
            <IconButton
              label={t('bold')}
              keys={`${MOD}B`}
              side="top"
              active={!!state?.bold}
              onClick={() => editor?.chain().focus().toggleBold().run()}
            >
              <TextBIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('italic')}
              keys={`${MOD}I`}
              side="top"
              active={!!state?.italic}
              onClick={() => editor?.chain().focus().toggleItalic().run()}
            >
              <TextItalicIcon size={16} weight="bold" />
            </IconButton>
            <LinkButton editor={editor} active={!!state?.link} />
            <IconButton
              label={t('bullets')}
              keys={`${MOD}⇧8`}
              side="top"
              active={!!state?.bullets}
              onClick={() => editor?.chain().focus().toggleBulletList().run()}
            >
              <ListBulletsIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('numbers')}
              keys={`${MOD}⇧7`}
              side="top"
              active={!!state?.numbers}
              onClick={() => editor?.chain().focus().toggleOrderedList().run()}
            >
              <ListNumbersIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('code')}
              keys={`${MOD}E`}
              side="top"
              active={!!state?.code}
              onClick={() => editor?.chain().focus().toggleCode().run()}
            >
              <CodeIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t('codeBlock')}
              side="top"
              active={!!state?.block}
              onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
            >
              <CodeBlockIcon size={16} weight="fill" />
            </IconButton>
            <IconButton label={t('mention')} side="top" onClick={openMentions}>
              <AtIcon size={16} weight="bold" />
            </IconButton>
            <IconButton
              label={t(filled ? 'send' : 'sendEmpty')}
              keys={filled ? t('enterKey') : undefined}
              side="top"
              aria-disabled={!filled}
              onClick={submit}
              className={cn(
                'ml-auto shrink-0!',
                filled ? 'bg-blue text-white hover:bg-blue-hover hover:text-white active:bg-blue-hover' : 'text-faint',
              )}
            >
              <PaperPlaneRightIcon size={16} weight="fill" />
            </IconButton>
          </div>
        </div>
      </MentionList>
      <Hint ids={mentioned(state?.mentions ?? '')} on={filled} />
    </div>
  );
}

/* ---------- Line under the field ---------- */

/** What sending will start: a debate, or the answer of one model. It keeps its place, so that nothing moves. */
function Hint({ ids, on }: { ids: string[]; on: boolean }) {
  const t = useT('chat');
  const names = useNames();
  const { data } = useAgents();
  const { data: settings } = useSettings();
  const able = data?.filter((a) => a.available).map((a) => a.id) ?? [];
  const called = ids.length && !ids.includes(ALL) ? ids : able;
  return (
    <p aria-live="polite" className="h-[26px] truncate px-1 pt-1.5 text-[13px] leading-[18px] text-soft">
      {on && called.length === 1 && t('hintOne', { name: names(called) })}
      {on && called.length > 1 && t('hintDebate', { names: names(called), rounds: settings?.rounds ?? 3 })}
    </p>
  );
}

/* ---------- Link ---------- */

function LinkButton({ editor, active }: { editor: Editor | null; active: boolean }) {
  const t = useT('chat');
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
    const url = toHref(typed);
    if (/\s/.test(typed) || !/^(https?:\/\/|mailto:|\/)/i.test(url) || !URL.canParse(url, location.origin))
      return setError(true);
    editor.view.focus();
    if (editor.state.selection.empty && !active) {
      editor
        .chain()
        .focus()
        .insertContent([
          { type: 'text', text: typed, marks: [{ type: 'link', attrs: { href: url } }] },
          { type: 'text', text: ' ' },
        ])
        .run();
    } else {
      // The caret leaves the link: the text that follows is not part of it.
      editor
        .chain()
        .focus()
        .extendMarkRange('link')
        .setLink({ href: url })
        .command(({ tr, commands }) => commands.setTextSelection(tr.selection.to))
        .unsetMark('link')
        .run();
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
      trigger={
        <IconButton label={t('link')} side="top" active={active}>
          <LinkSimpleIcon size={16} weight="bold" />
        </IconButton>
      }
    >
      <form onSubmit={apply}>
        <Input
          aria-label={t('linkAddress')}
          placeholder={t('linkPlaceholder')}
          inputMode="url"
          autoComplete="off"
          value={href}
          aria-invalid={error}
          onChange={(e) => (setHref(e.target.value), setError(false))}
        />
        {error && (
          <p role="alert" className="mt-1 text-[13px] text-red">
            {t('linkInvalid')}
          </p>
        )}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {active && (
            <Button size="sm" onClick={remove}>
              {t('removeLink')}
            </Button>
          )}
          <Button size="sm" variant="primary" type="submit">
            {t(active ? 'changeLink' : 'addLink')}
          </Button>
        </div>
      </form>
    </Popover>
  );
}
