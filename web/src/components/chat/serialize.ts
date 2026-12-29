import type { JSONContent } from '@tiptap/react';

// Document of the composer to markdown. In the composer a paragraph is a line: two paragraphs give "a\nb", an empty one
// gives the blank line. A model that is mentioned gives `<@id>`.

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
