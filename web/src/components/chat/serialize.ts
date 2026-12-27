import type { JSONContent } from '@tiptap/react';
import type { Nodes, Parent } from 'mdast';
import { fromMarkdown as parse, type Extension as TreeExtension } from 'mdast-util-from-markdown';
import type { Code, State, Extension as SyntaxExtension, Tokenizer } from 'micromark-util-types';

// Document of the composer <-> markdown of a message. In the composer a paragraph is a line: two
// paragraphs give "a\nb", an empty one gives the blank line. Reading and display share the same
// parser: what is written here is read back exactly.

/* ---------- Mention `<@id>`: a real markdown syntax ---------- */

// An id may contain `-_x_-`, which markdown would read as italics: the mention is therefore recognised
// before emphasis, by the parser itself, and never inside code.
const idChar = (c: Code) =>
  c !== null && ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95);

const tokenizeMention: Tokenizer = (effects, ok, nok) => {
  const name = 'mention' as 'data';
  const start: State = (c) => {
    effects.enter(name);
    effects.consume(c);
    return at;
  };
  const at: State = (c) => {
    if (c !== 64) return nok(c);
    effects.consume(c);
    return first;
  };
  const rest: State = (c) => {
    if (c !== 62 && !idChar(c)) return nok(c);
    effects.consume(c);
    if (c !== 62) return rest;
    effects.exit(name);
    return ok;
  };
  const first: State = (c) => (idChar(c) ? rest(c) : nok(c));
  return start;
};

const mentionSyntax: SyntaxExtension = { text: { 60: { name: 'mention', tokenize: tokenizeMention } } };
const mentionTree = {
  enter: {
    mention(this: { enter(n: unknown, t: unknown): void; sliceSerialize(t: unknown): string }, token: unknown) {
      const id = this.sliceSerialize(token).slice(2, -1);
      this.enter(
        { type: 'mention', id, children: [], data: { hName: 'span', hProperties: { dataMention: id } } },
        token,
      );
    },
  },
  exit: {
    mention(this: { exit(t: unknown): void }, token: unknown) {
      this.exit(token);
    },
  },
} as unknown as TreeExtension;

/** Remark plugin: `<@id>` becomes `<span data-mention="id">`. */
export function remarkMentions(this: unknown) {
  const data = (this as { data(): { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] } }).data();
  (data.micromarkExtensions ??= []).push(mentionSyntax);
  (data.fromMarkdownExtensions ??= []).push(mentionTree);
}

/* ---------- Depth ---------- */

/**
 * A line that opens a hundred quotes or lists, or two hundred stars. The parser takes seconds on it: such a text is
 * shown as written.
 */
export const isKnotted = (md: string) =>
  /^(?:[ \t]*(?:>|(?:[*+-]|\d{1,9}[.)])[ \t])){100}|[*_]{200}(?=[^\s*_])/m.test(md);

const DEEPEST = 30;
/**
 * Under thirty levels, the source replaces the blocks. Everything after the parser walks the tree by recursion: a few
 * thousand quotes in one message would take the whole page down.
 */
export function shallow<T extends Nodes>(tree: T, md: string): T {
  let level: Nodes[] = [tree];
  for (let depth = 0; level.length; depth++) {
    level = level.flatMap((n) => {
      if (!('children' in n)) return [];
      const [first, last] = [n.children[0], n.children.at(-1)];
      if (!first || !last) return [];
      if (depth < DEEPEST) return n.children as Nodes[];
      const [start, end] = [first.position!.start, last.position!.end];
      n.children = [{ type: 'text', value: md.slice(start.offset, end.offset), position: { start, end } }];
      return [];
    });
  }
  return tree;
}

const read = (md: string) => shallow(parse(md, { extensions: [mentionSyntax], mdastExtensions: [mentionTree] }), md);

/* ---------- Space between blocks ---------- */

type Kind = 'p' | 'ul' | 'ol' | 'ol1' | 'code';

/** Blank lines without which markdown would attach `next` to the block before it. */
const minGap = (prev: Kind, next: Kind) =>
  (next === 'p' && prev !== 'p' && prev !== 'code') || (next === 'ol' && prev !== 'code') ? 1 : 0;

/* ---------- Document to markdown ---------- */

const URL_RE = /https?:\/\/[^\s<>]*[^\s<>.,;:!?()[\]{}'"’”»*_~`|\\]/g;
/** The address found, with the final parentheses that close one of its own: `…/Agora_(disambiguation)`. */
function wholeUrl(url: string, rest: string) {
  const count = (c: string) => url.split(c).length;
  for (let i = 0; rest[i] === ')' && count('(') > count(')'); i++) url += ')';
  return url;
}
const isUrl = (s: string) => /^https?:\/\/[^\s<>]+$/.test(s);

const ws = (c: string | undefined) => c !== undefined && /\s/.test(c);
// One UTF-16 unit at a time, like micromark: half an emoji counts as a letter.
const letter = (c: string | undefined) => c !== undefined && !/[\s\p{P}\p{S}]/u.test(c);
const entity = (char: string) => `&#x${char.codePointAt(0)!.toString(16)};`;

interface Piece {
  kind: 'text' | 'space' | 'code' | 'mention' | 'url';
  text: string;
  /** From the outside in: link, bold, italic. */
  marks: string[];
}

function pieces(nodes: JSONContent[]): Piece[] {
  const out: Piece[] = [];
  for (const n of nodes) {
    const has = (t: string) => n.marks?.find((m) => m.type === t);
    const href = has('link')?.attrs?.href as string | undefined;
    const marks = [href ? `link:${href}` : '', has('bold') ? '**' : '', has('italic') ? '_' : ''].filter(Boolean);
    if (n.type === 'mention') out.push({ kind: 'mention', text: `<@${n.attrs?.id}>`, marks });
    if (n.type === 'hardBreak') out.push({ kind: 'space', text: ' ', marks });
    if (n.type !== 'text' || !n.text) continue;
    const text = n.text.replace(/[\r\n]+/g, ' ');
    if (has('code')) {
      out.push({ kind: 'code', text, marks: marks.filter((m) => m.startsWith('link:')) });
      continue;
    }
    // Spaces at the edges leave the marks: `** a**` would not be bold.
    const [, before, core, after] = text.match(/^(\s*)(.*?)(\s*)$/s)!;
    if (before) out.push({ kind: 'space', text: before, marks });
    if (core && href) out.push({ kind: 'text', text: core, marks });
    else if (core) {
      let at = 0;
      for (const m of core.matchAll(URL_RE)) {
        if (m.index > at) out.push({ kind: 'text', text: core.slice(at, m.index), marks });
        const url = wholeUrl(m[0], core.slice(m.index + m[0].length));
        out.push({ kind: 'url', text: url, marks });
        at = m.index + url.length;
      }
      if (at < core.length) out.push({ kind: 'text', text: core.slice(at), marks });
    }
    if (after) out.push({ kind: 'space', text: after, marks });
  }
  const solid = (i: number, step: number) => {
    while (out[i]?.kind === 'space') i += step;
    return out[i];
  };
  return out.map((p, i) => {
    if (p.kind === 'space') {
      // A space keeps only the marks open on both sides of it: never at the edge of a mark.
      const [a, b] = [solid(i, -1)?.marks ?? [], solid(i, 1)?.marks ?? []];
      return { ...p, marks: a.slice(0, a.findIndex((m, j) => m !== b[j]) >>> 0) };
    }
    const link = p.marks.find((m) => m.startsWith('link:'));
    const alone = !out[i - 1]?.marks.includes(link!) && !out[i + 1]?.marks.includes(link!);
    return link === `link:${p.text}` && alone && isUrl(p.text) ? { ...p, kind: 'url', marks: p.marks.slice(1) } : p;
  });
}

function escapeText(s: string, marks: string[]) {
  const italic = marks.includes('_');
  const link = marks[0]?.startsWith('link:');
  return s.replace(/[\\`*_~[\]<&]/g, (c, i: number) => {
    const [prev, next] = [s[i - 1], s[i + 1]];
    if (c === '_' && !italic && letter(prev) && letter(next)) return c;
    if (c === '*' && ws(prev) && ws(next)) return c;
    if (c === '~' && ws(prev) && next !== '~') return c;
    if (c === ']' && !link) return c;
    if (c === '<') return next === '@' ? '&lt;' : next && /[\s\d=]/.test(next) ? c : '\\<';
    if (c === '&' && !/^&#?\w+;/.test(s.slice(i))) return c;
    return `\\${c}`;
  });
}

function codeSpan(s: string) {
  const fence = '`'.repeat(Math.max(0, ...[...s.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  const pad = /^`|`$/.test(s) || (/^ .* $/.test(s) && s.trim()) ? ' ' : '';
  return fence + pad + s + pad + fence;
}

function inline(nodes: JSONContent[]): string {
  const list = pieces(nodes);
  while (list.at(-1)?.kind === 'space') list.pop();
  // Typed or pasted indentation survives as non-breaking spaces: markdown would drop the others.
  let indent = '';
  while (list[0]?.kind === 'space') indent += list.shift()!.text.replace(/\t/g, '    ').replace(/\s/g, '\u00a0');

  let out = '';
  let open: string[] = [];
  /** The mark just closed only closes before a space or a punctuation sign. */
  let guard = false;

  const close = (mark: string) => {
    if (mark.startsWith('link:')) {
      const href = mark.slice(5).replace(/[\s<>()\\]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
      out += `](${href.replace(/&(?=#?\w+;)/g, '\\&')})`;
      guard = false;
      return;
    }
    guard = mark === '_' || !letter(out.at(-1));
    out += mark;
  };
  const start = (mark: string, next: string | undefined) => {
    guard = false;
    if (mark.startsWith('link:')) {
      if (out.endsWith('!')) out = `${out.slice(0, -1)}\\!`;
      out += '[';
      return;
    }
    // Same rule when opening: the letter right before becomes an entity, the only way to keep the mark.
    if (letter(out.at(-1)) && (mark === '_' || !letter(next))) {
      const last = [...out].at(-1)!;
      out = out.slice(0, -last.length) + entity(last);
    }
    out += mark;
  };

  for (const p of list) {
    let same = 0;
    while (same < open.length && open[same] === p.marks[same]) same++;
    for (const m of open.slice(same).reverse()) close(m);
    let text =
      p.kind === 'text'
        ? escapeText(p.text, p.marks)
        : p.kind === 'code'
          ? codeSpan(p.text)
          : p.kind === 'url'
            ? `<${p.text}>`
            : p.text;
    p.marks.slice(same).forEach((m, i, opened) => start(m, i + 1 < opened.length ? '*' : text[0]));
    open = p.marks;
    const [first] = text;
    if (guard && first && letter(text[0])) {
      text = entity(first) + text.slice(first.length);
    }
    guard = false;
    out += text;
  }
  for (const m of [...open].reverse()) close(m);

  if (!out || indent) return out && indent + out;
  return out
    .replace(/^(?:#{1,6}(?=\s|$)|>|[-+](?=[-+\s|:]|$)|=+$|:(?=\s*-)|\|(?=[\s:|-]*$))/, '\\$&')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
}

function docKind(n: JSONContent): Kind {
  if (n.type === 'bulletList') return 'ul';
  if (n.type === 'orderedList') return (n.attrs?.start ?? 1) === 1 ? 'ol1' : 'ol';
  return n.type === 'codeBlock' ? 'code' : 'p';
}

function block(n: JSONContent, alt: boolean): string {
  if (n.type === 'codeBlock') {
    const code = n.content?.map((c) => c.text ?? '').join('') ?? '';
    if (!code.trim()) return '';
    const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));
    return `${fence}${n.attrs?.language ?? ''}\n${code}\n${fence}`;
  }
  if (n.type === 'bulletList' || n.type === 'orderedList') {
    return (n.content ?? [])
      .map((item) => blocks(item.content ?? []))
      .filter(Boolean)
      .map((item, i) => {
        const marker =
          n.type === 'bulletList' ? (alt ? '* ' : '- ') : `${(n.attrs?.start ?? 1) + i}${alt ? ')' : '.'} `;
        return marker + item.replace(/\n(?=[^\n])/g, `\n${' '.repeat(marker.length)}`);
      })
      .join('\n');
  }
  return inline(n.content ?? []);
}

function blocks(nodes: JSONContent[]): string {
  let out = '';
  let prev: Kind | null = null;
  let alt = false;
  let empty = 0;
  for (const n of nodes) {
    const kind = docKind(n);
    // Two neighbouring lists of the same type would merge: the second one changes its marker.
    const nextAlt: boolean = kind !== 'p' && kind !== 'code' && prev?.slice(0, 2) === kind.slice(0, 2) && !alt;
    const text = block(n, nextAlt);
    if (!text) {
      empty++;
      continue;
    }
    if (prev) out += '\n'.repeat(1 + empty + minGap(prev, kind));
    out += text;
    prev = kind;
    alt = nextAlt;
    empty = 0;
  }
  return out;
}

/** Markdown of the document, or an empty string when there is nothing to send. */
export const toMarkdown = (doc: JSONContent): string => blocks(doc.content ?? []);

/* ---------- Markdown to document ---------- */

type Marks = NonNullable<JSONContent['marks']>;
const paragraph = (content: JSONContent[]): JSONContent =>
  content.length ? { type: 'paragraph', content } : { type: 'paragraph' };

export function fromMarkdown(md: string, nameOf: (id: string) => string): JSONContent {
  const source = (n: Nodes) => md.slice(n.position!.start.offset, n.position!.end.offset);

  function lines(parent: Parent): JSONContent[][] {
    const out: JSONContent[][] = [[]];
    const text = (value: string, marks: Marks) =>
      value.split('\n').forEach((line, i) => {
        if (i) out.push([]);
        if (line) out.at(-1)!.push(marks.length ? { type: 'text', text: line, marks } : { type: 'text', text: line });
      });
    const walk = (n: Nodes, marks: Marks): void => {
      if ((n.type as string) === 'mention') {
        const { id } = n as unknown as { id: string };
        const node: JSONContent = { type: 'mention', attrs: { id, label: nameOf(id), mentionSuggestionChar: '@' } };
        out.at(-1)!.push(marks.length ? { ...node, marks } : node);
      } else if (n.type === 'text') text(n.value, marks);
      else if (n.type === 'break') out.push([]);
      else if (n.type === 'inlineCode') text(n.value, [{ type: 'code' }]);
      else if (n.type === 'strong') n.children.forEach((c) => walk(c, [...marks, { type: 'bold' }]));
      else if (n.type === 'emphasis') n.children.forEach((c) => walk(c, [...marks, { type: 'italic' }]));
      else if (n.type === 'link')
        n.children.forEach((c) => walk(c, [{ type: 'link', attrs: { href: n.url } }, ...marks]));
      else text(source(n), marks);
    };
    parent.children.forEach((c) => walk(c, []));
    return out;
  }

  function convert(nodes: Nodes[]): JSONContent[] {
    const out: JSONContent[] = [];
    let prev: { kind: Kind; end: number } | null = null;
    for (const n of nodes) {
      const kind: Kind =
        n.type === 'list'
          ? n.ordered
            ? (n.start ?? 1) === 1
              ? 'ol1'
              : 'ol'
            : 'ul'
          : n.type === 'code'
            ? 'code'
            : 'p';
      const blank: number = prev ? n.position!.start.line - prev.end - 1 - minGap(prev.kind, kind) : 0;
      for (let i = 0; i < blank; i++) out.push(paragraph([]));
      prev = { kind, end: n.position!.end.line };

      if (n.type === 'paragraph') out.push(...lines(n).map(paragraph));
      else if (n.type === 'code')
        out.push({
          type: 'codeBlock',
          attrs: { language: n.lang ?? null },
          ...(n.value && { content: [{ type: 'text', text: n.value }] }),
        });
      else if (n.type === 'list') {
        const content = n.children.map((item) => {
          const inner = convert(item.children);
          return { type: 'listItem', content: inner[0]?.type === 'paragraph' ? inner : [paragraph([]), ...inner] };
        });
        out.push(
          n.ordered
            ? { type: 'orderedList', attrs: { start: n.start ?? 1 }, content }
            : { type: 'bulletList', content },
        );
      }
      // Heading, quote, table: the composer does not edit them, their source stays readable as is.
      else
        out.push(
          ...source(n)
            .split('\n')
            .map((l) => paragraph(l ? [{ type: 'text', text: l }] : [])),
        );
    }
    return out;
  }

  const content = isKnotted(md)
    ? md.split('\n').map((l) => paragraph(l ? [{ type: 'text', text: l }] : []))
    : convert(read(md).children);
  return { type: 'doc', content: content.length ? content : [paragraph([])] };
}

/* ---------- Markdown to plain text ---------- */

/** The text as people read it, without marks or escapes: copy of a message, preview of a notification. */
export function plainText(md: string, nameOf: (id: string) => string | undefined): string {
  const inline = (n: Nodes): string => {
    if ((n.type as string) === 'mention') return `@${nameOf((n as unknown as { id: string }).id) ?? '?'}`;
    if (n.type === 'break') return '\n';
    if (n.type === 'image') return n.alt || n.url;
    if ('children' in n) return (n.children as Nodes[]).map(inline).join('');
    return 'value' in n ? n.value : md.slice(n.position!.start.offset, n.position!.end.offset);
  };
  const block = (n: Nodes): string => {
    if (n.type === 'list') {
      return stack(n.children, (item, i) => {
        const marker = n.ordered ? `${(n.start ?? 1) + i}. ` : '- ';
        return marker + block(item).replace(/\n(?=[^\n])/g, `\n${' '.repeat(marker.length)}`);
      });
    }
    return n.type === 'root' || n.type === 'listItem' || n.type === 'blockquote' ? stack(n.children, block) : inline(n);
  };
  // Blank lines of the source are kept: two blocks without one stay together.
  const stack = <T extends Nodes>(nodes: T[], one: (n: T, i: number) => string) =>
    nodes
      .map((n, i) => {
        const before = nodes[i - 1];
        const lines = before ? n.position!.start.line - before.position!.end.line : 0;
        return (before ? '\n'.repeat(Math.max(1, lines)) : '') + one(n, i);
      })
      .join('');
  return isKnotted(md) ? md : block(read(md));
}

/* ---------- Typography ---------- */

/**
 * Non-breaking spaces of French: « 9 h 30 », « 100 % », « 7 200 $ », double punctuation. For display only; other
 * languages are left alone.
 */
export const nbsp = (s: string, locale: string) =>
  locale !== 'fr'
    ? s
    : s
        .replace(/(\d) (?=h(?!\p{L}))/gu, '$1\u00a0')
        .replace(/(\d\u00a0?h) (?=\d)/g, '$1\u00a0')
        .replace(/(?<!\d)(\d{1,3}) (?=\d{3}(?!\d))/g, '$1\u00a0')
        .replace(/ (?=[%€$£:;?!»](?![\p{L}\p{N}]))/gu, '\u00a0')
        .replace(/« /g, '«\u00a0');
