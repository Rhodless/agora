import { Fragment, type Schema, Slice } from '@tiptap/pm/model';
import type { JSONContent } from '@tiptap/react';
import type { List, Nodes, PhrasingContent } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';

// Markdown pasted in a page becomes its blocks. Messages have their own reader, chat/serialize.ts: a message keeps
// headings and quotes as they were typed, a page turns them into blocks.

/** A heading, a list, a quote, a fence, a divider or a table at the start of a line. */
const BLOCK = /^ {0,3}(#{1,6} |[-*+] |\d{1,9}[.)] |> ?\S|```|~~~|([-*_] *){3,}$|\|.+\|\s*$)/m;

/** An address that runs something is not a link. */
const SAFE = /^(https?:|mailto:|tel:|[/#])/i;

type Marks = NonNullable<JSONContent['marks']>;

/** Blocks of a markdown text, or `null` when it is only plain text. */
export const blocksOf = (md: string) => (BLOCK.test(md.replace(/\r\n?/g, '\n').trimEnd()) ? pageOf(md) : null);

/** Blocks of any markdown text. `wrap` replaces the line breaks inside a paragraph, kept by default. */
export function pageOf(md: string, wrap?: string): JSONContent[] {
  md = md.replace(/\r\n?/g, '\n').trimEnd();
  const source = (n: Nodes) => md.slice(n.position!.start.offset, n.position!.end.offset);

  const text = (value: string, marks: Marks): JSONContent[] =>
    (wrap === undefined ? value.split('\n') : [value.replaceAll('\n', wrap)]).flatMap((line, i) => [
      ...(i ? [{ type: 'hardBreak' }] : []),
      // The parser only knows the common syntax: "~~" comes from GitHub's.
      ...line
        .split(/~~(?=\S)(.+?)~~/)
        .map((part, j) => ({ type: 'text', text: part, marks: j % 2 ? [...marks, { type: 'strike' }] : marks }))
        .filter((n) => n.text),
    ]);

  const inline = (nodes: PhrasingContent[], marks: Marks = []): JSONContent[] =>
    nodes.flatMap((n): JSONContent[] => {
      if (n.type === 'text') return text(n.value, marks);
      if (n.type === 'break') return [{ type: 'hardBreak' }];
      if (n.type === 'inlineCode')
        return [{ type: 'text', text: n.value.replace(/\n/g, ' '), marks: [{ type: 'code' }] }];
      if (n.type === 'strong') return inline(n.children, [...marks, { type: 'bold' }]);
      if (n.type === 'emphasis') return inline(n.children, [...marks, { type: 'italic' }]);
      if ((n.type === 'link' || n.type === 'image') && SAFE.test(n.url)) {
        const linked = [...marks, { type: 'link', attrs: { href: n.url } }];
        return n.type === 'link' ? inline(n.children, linked) : text(n.alt || n.url, linked);
      }
      return text(source(n), marks);
    });

  const paragraph = (content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });

  const list = (n: List): JSONContent[] => {
    const out: JSONContent[] = [];
    n.children.forEach((item, i) => {
      const [head, ...rest] = item.children;
      const line = head?.type === 'paragraph' ? inline(head.children) : [];
      const [first] = line;
      const task = first?.text?.match(/^\[([ xX])\](?:\s+|$)/);
      if (first?.text && task) first.text = first.text.slice(task[0].length);
      const content = [paragraph(line.filter((c) => c.text !== '')), ...blocks(line.length ? rest : item.children)];
      // Bullets and tasks can share a list in markdown, not in the page.
      const type = task ? 'taskList' : n.ordered ? 'orderedList' : 'bulletList';
      if (out.at(-1)?.type !== type)
        out.push({ type, ...(type === 'orderedList' && { attrs: { start: (n.start ?? 1) + i } }), content: [] });
      out
        .at(-1)!
        .content!.push(
          task ? { type: 'taskItem', attrs: { checked: task[1] !== ' ' }, content } : { type: 'listItem', content },
        );
    });
    return out;
  };

  /** The page has no tables: a row becomes a line, as in body.tsx for the tables of a web page. */
  const table = (rows: string[]) =>
    rows
      .filter((row) => !/^[\s|:-]+$/.test(row))
      .map((row) => {
        const cells = row
          .trim()
          .replace(/^\||\|$/g, '')
          .split(/(?<!\\)\|/)
          .map((cell) => cell.trim().replaceAll('\\|', '|'));
        const [line] = fromMarkdown(cells.join(' | ')).children;
        return paragraph(line?.type === 'paragraph' ? inline(line.children) : text(cells.join(' | '), []));
      });

  const blocks = (nodes: Nodes[]): JSONContent[] =>
    nodes.flatMap((n): JSONContent[] => {
      if (n.type === 'paragraph') {
        const rows = source(n).split('\n');
        return rows.length > 1 && rows.every((row) => /^\s*\|.*\|\s*$/.test(row))
          ? table(rows)
          : [paragraph(inline(n.children))];
      }
      if (n.type === 'heading')
        return [{ type: 'heading', attrs: { level: Math.min(n.depth, 3) }, content: inline(n.children) }];
      if (n.type === 'list') return list(n);
      if (n.type === 'blockquote')
        return n.children.length ? [{ type: 'blockquote', content: blocks(n.children) }] : [];
      if (n.type === 'code')
        return [
          {
            type: 'codeBlock',
            attrs: { language: n.lang ?? null },
            content: n.value ? [{ type: 'text', text: n.value }] : [],
          },
        ];
      if (n.type === 'thematicBreak') return [{ type: 'horizontalRule' }];
      return [paragraph(text(source(n), []))];
    });

  return blocks(fromMarkdown(md).children);
}

/** The same, ready to paste: the text joins the lines around it, whole blocks do not. */
export function sliceOf(schema: Schema, md: string): Slice | null {
  const blocks = blocksOf(md)?.map((b) => schema.nodeFromJSON(b));
  if (!blocks?.length) return null;
  const open = (b?: (typeof blocks)[number]) => (b?.type.name === 'paragraph' ? 1 : 0);
  return new Slice(Fragment.from(blocks), open(blocks[0]), open(blocks.at(-1)));
}
