'use client';

import { useQueryClient } from '@tanstack/react-query';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import { Placeholder } from '@tiptap/extensions';
import type { Slice } from '@tiptap/pm/model';
import type { EditorProps } from '@tiptap/pm/view';
import { type Content, type Editor, EditorContent, getSchema, useEditor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import {
  type CSSProperties,
  type Ref,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { toast } from '@/components/ui/toast';
import { api, keys, saveBody } from '@/lib/client/api';
import { useT } from '@/lib/i18n';
import { local } from '@/lib/storage';
import type { ProblemDetail } from '@/lib/types';
import { blockKeys, slashMenu, type Words } from './blocks';
import { Handle } from './blocks-handle';
import { sliceOf } from './body-markdown';
import { same, toRemote } from './edits';
import { createSaver, type Draft, type SaveState } from './save';
import { FormatToolbar } from './toolbar';
import './editor.css';

export type { SaveState };
export interface PageEditorHandle {
  focus: () => void;
  /** Saves at once what is waiting. */
  flush: () => Promise<void>;
}

/** `words` gives the current language, which can change while the editor lives. */
const extensions = (words: () => Words) => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, defaultProtocol: 'https' },
    codeBlock: { enableTabIndentation: true, tabSize: 2 },
  }),
  TaskList,
  TaskItem.configure({
    nested: true,
    a11y: { checkboxLabel: (node) => node.firstChild?.textContent || words()('body.emptyCheckbox') },
  }),
  Placeholder.configure({
    placeholder: ({ editor, node }) =>
      node.type.name === 'heading'
        ? words()('body.placeholderHeading', { level: String(node.attrs.level) })
        : editor.isEmpty
          ? words()('body.placeholder')
          : words()('body.placeholderLine'),
  }),
  slashMenu(words),
  blockKeys,
];

/** The page has no tables: each pasted row becomes a line, its cells separated by "|". */
const flattenTables = (html: string) => {
  if (!/<table/i.test(html)) return html;
  const page = new DOMParser().parseFromString(html, 'text/html');
  // A layout table (email, website) keeps its blocks.
  for (const table of page.querySelectorAll<HTMLTableElement>(
    'table:not(:has(table, ul, ol, pre, blockquote, h1, h2, h3))',
  )) {
    const rows = [...table.rows];
    if (rows.every((r) => r.cells.length < 2)) continue;
    if (table.caption) table.before(...table.caption.childNodes);
    const lines = rows.map((row) => {
      const line = page.createElement('p');
      [...row.cells].forEach((cell, i) => {
        for (const block of cell.querySelectorAll('p, div, br')) block.replaceWith(...block.childNodes, ' ');
        line.append(i ? ' | ' : '', ...cell.childNodes);
      });
      return line;
    });
    table.replaceWith(...lines);
  }
  return page.body.innerHTML;
};

const contentOf = (e: Editor) => (e.isEmpty ? null : e.getJSON());

const draftKey = (id: string) => `draft:${id}`;
function readDraft(p: ProblemDetail): Draft | null {
  const d = local.read<Draft | null>(draftKey(p.id), null);
  if (!d || !same(d.body, p.body)) return d;
  // Already saved, but the page closed before the answer.
  local.write(draftKey(p.id), null);
  return null;
}

export function PageEditor({
  problem,
  onState,
  ref,
}: {
  problem: ProblemDetail;
  onState: (s: SaveState) => void;
  ref?: Ref<PageEditorHandle>;
}) {
  const qc = useQueryClient();
  const t = useT('problem');
  const words = useRef(t);
  useLayoutEffect(() => void (words.current = t), [t]);
  const { id, body, bodyVersion } = problem;
  const [draft] = useState(() => readDraft(problem));
  const [parts] = useState(() => extensions(() => words.current));
  const [conflict, setConflict] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [resolving, setResolving] = useState<'theirs' | 'mine' | null>(null);
  const live = useRef<Editor | null>(null);

  const [{ saver, page }] = useState(() => {
    const schema = getSchema(parts);
    /** As the editor writes it, with every attribute: a page written through the API would look changed everywhere. */
    const page = (p: Pick<ProblemDetail, 'body' | 'bodyVersion'>) => {
      try {
        return { bodyVersion: p.bodyVersion, body: p.body && schema.nodeFromJSON(p.body).toJSON() };
      } catch {
        return p;
      }
    };
    const saver = createSaver(page(problem), draft, {
      read: () => {
        if (!live.current) return null;
        // Read from the document: `getText` fails once the page is left and the editor destroyed.
        const { doc } = live.current.state;
        return { body: contentOf(live.current), bodyText: doc.textBetween(0, doc.content.size, '\n', '\n') };
      },
      show: (body) => {
        const editor = live.current!;
        editor.view.dispatch(
          toRemote(editor.state, body).setMeta('addToHistory', false).setMeta('preventUpdate', true),
        );
      },
      put: async (v) => {
        const { bodyVersion } = await saveBody(id, v);
        qc.setQueryData<ProblemDetail>(keys.problem(id), (p) =>
          p && p.bodyVersion < bodyVersion ? { ...p, body: v.body, bodyVersion } : p,
        );
        return bodyVersion;
      },
      latest: async () =>
        page(
          await qc.fetchQuery({
            queryKey: keys.problem(id),
            queryFn: () => api<ProblemDetail>(`/problems/${id}`),
            staleTime: 0,
          }),
        ),
      store: {
        keep: (d) => local.write(draftKey(id), d),
        forget: () => local.write(draftKey(id), null),
      },
      onState: (state, why) => {
        onState(state);
        setConflict(state === 'conflict');
        // It stays while the text is typed again, until the server accepts it.
        if (state !== 'saving') setRefusal(why ?? null);
      },
    });
    return { saver, page };
  });

  // A new object when the language changes: the editor redraws its placeholders with it.
  const editorProps = useMemo<EditorProps>(() => {
    /** The page would stay as it was without a word. */
    const refuseFiles = (data: DataTransfer | null) => {
      if (!data?.files.length || data.getData('text/plain')) return false;
      toast.error(t('body.noFiles'));
      return true;
    };
    return {
      attributes: { class: 'prose page-body outline-none', 'aria-label': t('body.label') },
      transformPastedHTML: flattenTables,
      clipboardTextParser: (text, _, plain, view) => (plain ? null : sliceOf(view.state.schema, text)) as Slice,
      handlePaste: (view, e) => {
        // VS Code adds its colours: the text of a markdown file is what was copied.
        if (/"mode":"markdown"/.test(e.clipboardData?.getData('vscode-editor-data') ?? ''))
          return view.pasteText(e.clipboardData!.getData('text/plain'));
        return refuseFiles(e.clipboardData);
      },
      handleDrop: (_, e) => refuseFiles(e.dataTransfer),
    };
  }, [t]);

  const editor = useEditor({
    extensions: parts,
    content: (draft ? draft.body : problem.body) as Content,
    immediatelyRender: false,
    // Archived, the page is read-only. It is drawn again when that changes: see `key` in document.tsx.
    editable: !problem.archivedAt,
    editorProps,
    // A click alone can add the empty line that ends the page: reading is not an edit.
    onUpdate: ({ transaction }) => transaction.docChanged && saver.edited(),
    onBlur: ({ event }) => {
      if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-editor-menu]')) return;
      void saver.flush();
    },
  });

  const focus = () => {
    editor?.commands.focus('start');
    // The command waits for a frame: the first letters typed would stay in the title.
    editor?.view.focus();
  };
  useImperativeHandle(ref, () => ({ focus, flush: saver.flush }));

  useEffect(() => {
    live.current = editor;
    if (editor) saver.open();
  }, [editor, saver]);

  useEffect(() => saver.remote(page({ body, bodyVersion })), [saver, page, body, bodyVersion]);

  useEffect(() => {
    // Tab hidden, closed or left: this is the last event every browser guarantees.
    const onHide = () => document.visibilityState === 'hidden' && saver.leave(false);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      saver.leave(true);
    };
  }, [saver]);

  const resolve = async (choice: 'theirs' | 'mine') => {
    if (!editor) return;
    setResolving(choice);
    const mine = editor.getJSON();
    try {
      await saver.resolve(choice);
      if (choice === 'theirs')
        toast.ok(t('body.theirsLoaded'), {
          label: t('body.restoreMine'),
          onClick: () => !editor.isDestroyed && editor.commands.setContent(mine, { emitUpdate: true }),
        });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setResolving(null);
  };

  return (
    // The margin belongs to it on a large screen: that is where the handle of a block appears.
    <div
      className="relative z-10 sm:-mx-12 sm:px-12"
      style={{ '--slash-filter': JSON.stringify(t('blocks.filter')) } as CSSProperties}
    >
      {conflict && (
        <div
          role="alert"
          className="mb-4 flex animate-fade flex-wrap items-center gap-2 rounded-md bg-tag-yellow px-3 py-2 text-sm text-tag-yellow-ink"
        >
          <p className="min-w-52 flex-1">
            {t.rich('body.conflict', { b: (c) => <span className="font-semibold">{c}</span> })}
          </p>
          <Button size="sm" loading={resolving === 'theirs'} disabled={!!resolving} onClick={() => resolve('theirs')}>
            {t('body.loadTheirs')}
          </Button>
          <Button size="sm" loading={resolving === 'mine'} disabled={!!resolving} onClick={() => resolve('mine')}>
            {t('body.keepMine')}
          </Button>
        </div>
      )}
      {refusal && (
        <p role="alert" className="mb-4 animate-fade rounded-md bg-tag-yellow px-3 py-2 text-sm text-tag-yellow-ink">
          {refusal}
        </p>
      )}
      {editor ? (
        <>
          {!problem.archivedAt && <Handle editor={editor} />}
          <EditorContent editor={editor} />
          {!problem.archivedAt && <FormatToolbar editor={editor} />}
        </>
      ) : (
        <div className="h-[88px] space-y-3 pt-1">
          <Skeleton className="w-full" />
          <Skeleton className="w-3/5" />
        </div>
      )}
    </div>
  );
}
