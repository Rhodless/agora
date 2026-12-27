'use client';

import { DOMSerializer, type Node as PageNode, type Schema } from '@tiptap/pm/model';
import { useLayoutEffect, useRef } from 'react';
import { useT } from '@/lib/i18n';
import { pageSchema } from './body';
import { pageWhile } from './draft-state';

// The same in every language.
let schema: Schema | undefined;

/**
 * The page while an agent writes it, drawn as the editor draws it: when the editor takes its place, nothing moves.
 * Read-only, and apart from the editor, where someone may have a text that is not saved yet.
 */
export function DraftText({ text, under }: { text: string; under: unknown }) {
  const t = useT('problem');
  const box = useRef<HTMLDivElement>(null);
  const drawn = useRef<PageNode | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    let page: PageNode;
    try {
      page = (schema ??= pageSchema(t)).nodeFromJSON(pageWhile(text, under));
    } catch {
      return; // A block this version does not know: the page shows once it is written.
    }
    const draw = DOMSerializer.fromSchema(page.type.schema);
    // Only what has changed is drawn again: a text being selected stays selected.
    page.forEach((block, _, i) => {
      const old = el.children[i];
      if (old && drawn.current?.maybeChild(i)?.eq(block)) return;
      const next = draw.serializeNode(block) as HTMLElement;
      if (block.isTextblock && !block.childCount) next.append(document.createElement('br'));
      if (old) return old.replaceWith(next);
      next.classList.add('animate-fade');
      el.append(next);
    });
    while (el.children.length > page.childCount) el.lastElementChild!.remove();
    drawn.current = page;
  }, [text, under, t]);
  return <div ref={box} role="document" aria-label={t('body.label')} className="tiptap ProseMirror prose page-body" />;
}
