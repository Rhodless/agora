import type { JSONContent } from '@tiptap/react';
import type { ProblemDetail } from '../../lib/types.ts';
import { pageOf } from './body-markdown.ts';

/** Where the page written by an agent stands. */
export function stateOf({ draft, body }: Pick<ProblemDetail, 'draft' | 'body'>) {
  const writing = draft?.status === 'writing';
  /** Written, but not on the page: the agent was cut, or someone edited the page meanwhile. */
  const left = !!draft?.text && !writing;
  return {
    writing,
    left,
    /** The agent's text is drawn in the place of the editor. */
    live: writing || (left && !body),
    /** Its sentence can be sent again. */
    ended: draft?.status === 'stopped' || draft?.status === 'error',
  };
}

/** The title on screen: the one the agent chose already shows before it is saved. */
export function titleOf(p: Pick<ProblemDetail, 'title' | 'draft' | 'body' | 'archivedAt'>): string {
  const { writing, live } = stateOf(p);
  return (!p.archivedAt && live && (writing || !p.title) && p.draft?.title) || p.title;
}

/**
 * The page while an agent writes `text` over `under`, the one that is there: what it has not reached yet stays, so
 * that the page never folds up. It ends with an empty line, as in the editor.
 */
export function pageWhile(text: string, under: unknown): JSONContent {
  const blocks = pageOf(text, ' ');
  const old = (under as JSONContent | null)?.content ?? [];
  const content = [...blocks, ...old.slice(blocks.length)];
  return { type: 'doc', content: content.at(-1)?.type === 'paragraph' ? content : [...content, { type: 'paragraph' }] };
}
