'use client';

import { useQueryClient } from '@tanstack/react-query';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import { Placeholder } from '@tiptap/extensions';
import { type Content, type Editor, EditorContent, useEditor } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { Skeleton } from '@/components/ui/display';
import { toast } from '@/components/ui/toast';
import { api, ApiError, keys, saveBody } from '@/lib/client/api';
import type { ProblemDetail } from '@/lib/types';
import { SlashMenu } from './blocks';
import { toRemote } from './edits';
import { Toolbar } from './toolbar';
import './editor.css';

export type SaveState = 'saved' | 'saving' | 'failed' | 'conflict';
export interface BodyHandle {
  focus: () => void;
  /** Enregistre tout de suite ce qui attend. */
  flush: () => Promise<void>;
}

interface Draft {
  body: unknown;
  version: number;
}

const EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, defaultProtocol: 'https' } }),
  TaskList,
  TaskItem.configure({ nested: true, a11y: { checkboxLabel: (node) => node.firstChild?.textContent || 'Case sans texte' } }),
  Placeholder.configure({
    placeholder: ({ editor, node }) =>
      node.type.name === 'heading'
        ? `Titre ${node.attrs.level}`
        : editor.isEmpty
          ? 'Décrivez le problème, le contexte, ce qui bloque. Tapez / pour les blocs.'
          : 'Tapez / pour les blocs',
  }),
  SlashMenu,
];

/** La page n'a pas de tableau : chaque rangée collée devient une ligne, ses cellules séparées par « | ». */
const flattenTables = (html: string) => {
  if (!/<table/i.test(html)) return html;
  const page = new DOMParser().parseFromString(html, 'text/html');
  // Un tableau de mise en page (courriel, site) garde ses blocs.
  for (const table of page.querySelectorAll<HTMLTableElement>('table:not(:has(table, ul, ol, pre, blockquote, h1, h2, h3))')) {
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

const EDITOR_PROPS = { attributes: { class: 'prose page-body outline-none', 'aria-label': 'Description du problème' }, transformPastedHTML: flattenTables };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const contentOf = (e: Editor): Content => (e.isEmpty ? null : e.getJSON());

// Copie locale de ce que le serveur n'a pas encore confirmé : elle survit à un conflit, une panne ou une fermeture.
const draftKey = (id: string) => `agora:brouillon:${id}`;
function readDraft(p: ProblemDetail): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(p.id)) ?? 'null') as Draft | null;
    if (!d || !same(d.body, p.body)) return d;
    // Déjà enregistrée, mais la page s'est fermée avant la réponse : gardée, elle passerait plus tard pour un conflit.
    localStorage.removeItem(draftKey(p.id));
    return null;
  } catch {
    return null;
  }
}

export function Body({ problem, onState, ref }: { problem: ProblemDetail; onState: (s: SaveState) => void; ref?: Ref<BodyHandle> }) {
  const qc = useQueryClient();
  const { id } = problem;
  const [draft] = useState(() => readDraft(problem));
  const [conflict, setConflict] = useState(false);
  const [resolving, setResolving] = useState<'theirs' | 'mine' | null>(null);
  // État de l'enregistrement, hors du rendu : `version` est celle dont part le texte affiché, jamais celle du cache.
  const s = useRef({
    editor: null as Editor | null,
    version: draft?.version ?? problem.bodyVersion,
    dirty: !!draft,
    conflict: false,
    gone: false,
    timer: undefined as ReturnType<typeof setTimeout> | undefined,
    running: null as Promise<void> | null,
  }).current;

  const latest = () => qc.fetchQuery({ queryKey: keys.problem(id), queryFn: () => api<ProblemDetail>(`/problems/${id}`), staleTime: 0 });

  const stash = () => {
    if (!s.editor || !s.dirty) return;
    try {
      localStorage.setItem(draftKey(id), JSON.stringify({ body: contentOf(s.editor), version: s.version } satisfies Draft));
    } catch {
      // Stockage plein ou refusé : le texte reste à l'écran.
    }
  };

  const save = async (): Promise<void> => {
    clearTimeout(s.timer);
    if (s.running) {
      await s.running;
      return s.dirty && !s.conflict ? save() : undefined;
    }
    if (!s.editor || !s.dirty || s.conflict) return;
    s.dirty = false;
    onState('saving');
    s.running = send(s.editor).finally(() => {
      s.running = null;
      sync();
    });
    return s.running;
  };

  const send = async (editor: Editor) => {
    const body = contentOf(editor);
    // Lu dans le document : `getText` échoue quand on a quitté la page et que l'éditeur est détruit.
    const { doc } = editor.state;
    try {
      const { bodyVersion } = await saveBody(id, { body, bodyText: doc.textBetween(0, doc.content.size, '\n', '\n'), bodyVersion: s.version });
      s.version = bodyVersion;
      qc.setQueryData<ProblemDetail>(keys.problem(id), (p) => (p && p.bodyVersion < bodyVersion ? { ...p, body, bodyVersion } : p));
      if (s.dirty) return;
      localStorage.removeItem(draftKey(id));
      onState('saved');
    } catch (e) {
      s.dirty = true;
      stash();
      if (e instanceof ApiError && e.status === 409) {
        const theirs = await latest().catch(() => null);
        // Même texte des deux côtés : notre envoi précédent était passé, seule sa réponse s'est perdue.
        if (theirs && same(theirs.body, body)) {
          s.version = theirs.bodyVersion;
        } else {
          s.conflict = true;
          setConflict(true);
          onState('conflict');
          return;
        }
      } else {
        onState('failed');
      }
      if (!s.gone) s.timer = setTimeout(save, 5000);
    }
  };

  /** Prend la version du serveur, même sous un curseur posé, sauf si une saisie attend d'être enregistrée. */
  const sync = () => {
    const { editor } = s;
    const now = qc.getQueryData<ProblemDetail>(keys.problem(id));
    if (!editor || !now || s.gone || s.dirty || s.running || s.conflict || now.bodyVersion <= s.version) return;
    s.version = now.bodyVersion;
    editor.view.dispatch(toRemote(editor.state, now.body).setMeta('addToHistory', false).setMeta('preventUpdate', true));
  };

  const editor = useEditor({
    extensions: EXTENSIONS,
    content: (draft ? draft.body : problem.body) as Content,
    immediatelyRender: false,
    editorProps: EDITOR_PROPS,
    onUpdate: () => {
      s.dirty = true;
      if (s.conflict) return stash();
      onState('saving');
      clearTimeout(s.timer);
      s.timer = setTimeout(save, 700);
    },
    onBlur: ({ event }) => {
      if (event.relatedTarget instanceof Element && event.relatedTarget.closest('[data-editor-menu]')) return;
      void save();
    },
  });

  const focus = () => {
    s.editor?.commands.focus('start');
    // La commande attend une image : les premières lettres tapées resteraient dans le titre.
    s.editor?.view.focus();
  };
  useImperativeHandle(ref, () => ({ focus, flush: save }));

  useEffect(() => {
    s.editor = editor;
    if (s.dirty) void save();
  }, [editor]);

  useEffect(sync, [editor, problem.bodyVersion]);

  useEffect(() => {
    s.gone = false;
    const leave = () => {
      stash();
      void save();
    };
    // Onglet masqué, fermé ou quitté : c'est le dernier évènement que tous les navigateurs garantissent.
    const onHide = () => document.visibilityState === 'hidden' && leave();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      s.gone = true;
      leave();
    };
  }, []);

  const resolve = async (choice: 'theirs' | 'mine') => {
    if (!editor) return;
    setResolving(choice);
    const theirs = await latest().catch((e: Error) => void toast.error(e.message));
    setResolving(null);
    if (!theirs || s.gone) return;
    const mine = editor.getJSON();
    s.version = theirs.bodyVersion;
    s.conflict = false;
    setConflict(false);
    if (choice === 'mine') return save();
    s.dirty = false;
    editor.commands.setContent((theirs.body ?? '') as Content, { emitUpdate: false });
    localStorage.removeItem(draftKey(id));
    onState('saved');
    toast.ok('Sa version est chargée', { label: 'Reprendre la mienne', onClick: () => !s.gone && editor.commands.setContent(mine, { emitUpdate: true }) });
  };

  return (
    <div>
      {conflict && (
        <div role="alert" className="mb-4 flex animate-fade flex-wrap items-center gap-2 rounded-md bg-tag-yellow px-3 py-2 text-sm text-tag-yellow-ink">
          <p className="min-w-52 flex-1">
            <span className="font-semibold">Quelqu’un a modifié cette page.</span> Votre texte est gardé ici, mais pas encore enregistré.
          </p>
          <Button size="sm" loading={resolving === 'theirs'} disabled={!!resolving} onClick={() => resolve('theirs')}>Charger sa version</Button>
          <Button size="sm" loading={resolving === 'mine'} disabled={!!resolving} onClick={() => resolve('mine')}>Garder la mienne</Button>
        </div>
      )}
      {editor ? (
        <>
          <EditorContent editor={editor} />
          <Toolbar editor={editor} />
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
