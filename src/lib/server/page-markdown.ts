import type { Nodes, PhrasingContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';

/** Nœud de l'éditeur de page (TipTap). */
export interface PageNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: PageNode[];
  text?: string;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

const node = (type: string, content: PageNode[], attrs?: PageNode['attrs']): PageNode => ({ type, ...(attrs && { attrs }), ...(content.length && { content }) });

function inline(nodes: PhrasingContent[], marks: NonNullable<PageNode['marks']> = []): PageNode[] {
  return nodes.flatMap((n): PageNode[] => {
    const text = (value: string, extra = marks): PageNode[] => (value ? [{ type: 'text', text: value, ...(extra.length && { marks: extra }) }] : []);
    if (n.type === 'text') return text(n.value.replace(/\n/g, ' '));
    if (n.type === 'inlineCode') return text(n.value, [{ type: 'code' }]);
    if (n.type === 'break') return [{ type: 'hardBreak' }];
    if (n.type === 'strong') return inline(n.children, [...marks, { type: 'bold' }]);
    if (n.type === 'emphasis') return inline(n.children, [...marks, { type: 'italic' }]);
    if (n.type === 'delete') return inline(n.children, [...marks, { type: 'strike' }]);
    if (n.type === 'link') return inline(n.children, /^(https?|mailto):/i.test(n.url) ? [...marks, { type: 'link', attrs: { href: n.url } }] : marks);
    if (n.type === 'image') return text(n.alt || n.url);
    return 'value' in n ? text(n.value) : [];
  });
}

const blocks = (nodes: Nodes[]): PageNode[] => nodes.flatMap(block);
/** Un élément de liste commence toujours par un paragraphe : c'est ce que l'éditeur attend. */
const item = (nodes: PageNode[]) => (nodes[0]?.type === 'paragraph' ? nodes : [node('paragraph', []), ...nodes]);

function block(n: Nodes): PageNode[] {
  if (n.type === 'paragraph') return [node('paragraph', inline(n.children))];
  if (n.type === 'heading') return [node('heading', inline(n.children), { level: Math.min(n.depth, 3) })];
  if (n.type === 'blockquote') return [node('blockquote', item(blocks(n.children)))];
  if (n.type === 'code') return [node('codeBlock', n.value ? [{ type: 'text', text: n.value }] : [], { language: n.lang ?? null })];
  if (n.type === 'thematicBreak') return [{ type: 'horizontalRule' }];
  if (n.type === 'list') {
    if (n.children.some((i) => typeof i.checked === 'boolean')) {
      return [node('taskList', n.children.map((i) => node('taskItem', item(blocks(i.children)), { checked: !!i.checked })))];
    }
    const items = n.children.map((i) => node('listItem', item(blocks(i.children))));
    return [n.ordered ? node('orderedList', items, { start: n.start ?? 1 }) : node('bulletList', items)];
  }
  // L'éditeur n'a pas de tableau : une ligne par rangée, comme au collage.
  if (n.type === 'table') return n.children.map((r) => node('paragraph', r.children.flatMap((c, i) => [...(i ? [{ type: 'text', text: ' | ' }] : []), ...inline(c.children)])));
  return 'value' in n && n.value ? [node('paragraph', [{ type: 'text', text: n.value }])] : [];
}

export const pageFromMarkdown = (md: string): PageNode[] => blocks(fromMarkdown(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }).children);

/** Texte brut d'une page, un bloc par ligne, comme l'enregistre l'éditeur. */
export function pageText(nodes: PageNode[]): string {
  const one = (n: PageNode): string => {
    if (n.text) return n.text;
    if (n.type === 'hardBreak') return '\n';
    const parts = (n.content ?? []).map(one);
    return parts.join(n.content?.[0]?.type === 'text' || n.type === 'paragraph' || n.type === 'heading' ? '' : '\n');
  };
  return nodes.map(one).join('\n');
}
