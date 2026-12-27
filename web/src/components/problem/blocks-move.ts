import { Fragment, type Node, type ResolvedPos, type Schema } from '@tiptap/pm/model';
import { NodeSelection, Selection, TextSelection, type Transaction } from '@tiptap/pm/state';
import { findSuggestionMatch } from '@tiptap/suggestion';

// What the handle, the "/" menu and the shortcuts do to a block. A block is a child of the page, or an item of a list
// at any depth, with what is nested under it. A quote is one block.

/** One block, or several in a row: positions in the same parent. */
export interface Range {
  from: number;
  to: number;
}
/** The nodes a page is made of, as the editor of body.tsx declares them. */
export type PageSchema = Schema<
  | 'doc'
  | 'paragraph'
  | 'heading'
  | 'bulletList'
  | 'orderedList'
  | 'listItem'
  | 'taskList'
  | 'taskItem'
  | 'blockquote'
  | 'codeBlock'
  | 'hardBreak'
>;
const schemaOf = (doc: Node) => doc.type.schema as PageSchema;

export type Kind = 'text' | 'heading1' | 'heading2' | 'heading3' | 'bullets' | 'numbers' | 'tasks' | 'quote' | 'code';

export const isList = (n: Node) => ['bulletList', 'orderedList', 'taskList'].includes(n.type.name);
export const isItem = (n: Node) => ['listItem', 'taskItem'].includes(n.type.name);
const isEmptyLine = (n?: Node | null) => n?.type.name === 'paragraph' && !n.content.size;

/** Start of the first line of text of a block. */
const textStart = (node: Node, pos: number): number =>
  node.isTextblock || !node.firstChild ? pos + 1 : textStart(node.firstChild, pos + 1);

/** The blocks around a position, from the outside in, and where their parent starts. */
function around($p: ResolvedPos, side: 1 | -1) {
  const out: (Range & { parent: number })[] = [];
  for (let d = 0; d <= $p.depth; d++) {
    if (isItem($p.node(d))) continue;
    if (d && !isList($p.node(d))) break;
    const parent = $p.start(d);
    if (d < $p.depth) out.push({ parent, from: $p.before(d + 1), to: $p.after(d + 1) });
    else
      out.push({
        parent,
        from: side > 0 ? $p.pos : $p.pos - ($p.nodeBefore?.nodeSize ?? 0),
        to: side > 0 ? $p.pos + ($p.nodeAfter?.nodeSize ?? 0) : $p.pos,
      });
  }
  return out;
}

/** The blocks a selection touches. */
export function blocksAt({ $from, $to }: Pick<Selection, '$from' | '$to'>): Range | null {
  const [a, b] = [around($from, 1), around($to, -1)];
  let found: Range | null = null;
  for (const [i, first] of a.entries()) {
    const last = b[i];
    if (first.parent !== last?.parent) break;
    found = { from: first.from, to: last.to };
    if (first.from !== last.from) break;
  }
  return found && found.from < found.to ? found : null;
}

function nodesIn(doc: Node, { from, to }: Range): Node[] {
  const out: Node[] = [];
  const $from = doc.resolve(from);
  for (let i = $from.index(), at = from; at < to; at += out.at(-1)!.nodeSize, i++) out.push($from.parent.child(i));
  return out;
}

/** The same blocks, able to live anywhere: items bring their list. */
function loose(doc: Node, range: Range): Node[] {
  const { parent } = doc.resolve(range.from);
  const nodes = nodesIn(doc, range);
  return isList(parent) ? [parent.copy(Fragment.from(nodes))] : nodes;
}

/** Two lists of the same kind that meet become one. */
function joinLists(tr: Transaction, pos: number) {
  const { nodeBefore: a, nodeAfter: b } = tr.doc.resolve(pos);
  if (!a || !b || !isList(a) || a.type !== b.type) return false;
  tr.join(pos);
  return true;
}

/**
 * Inserts blocks and returns where the first one is, inside its list if it has one. A list of another kind opens to let
 * them in.
 */
function put(tr: Transaction, pos: number, blocks: Node[]): number {
  const $pos = tr.doc.resolve(pos);
  if (isList($pos.parent)) {
    if (blocks.every((b) => b.type === $pos.parent.type)) {
      tr.insert(
        pos,
        blocks.flatMap((b) => [...b.content.content]),
      );
      return pos;
    }
    if (!$pos.nodeBefore) pos--;
    else {
      if ($pos.nodeAfter) tr.split(pos);
      pos++;
    }
  }
  tr.insert(pos, blocks);
  joinLists(
    tr,
    blocks.reduce((end, b) => end + b.nodeSize, pos),
  );
  const first = blocks[0] && isList(blocks[0]) ? pos + 1 : pos;
  return joinLists(tr, pos) ? first - 2 : first;
}

/** The last item takes its list along, and the page always keeps a line. */
function cut(tr: Transaction, { from, to }: Range) {
  const $from = tr.doc.resolve(from);
  if (isList($from.parent) && from === $from.start() && to === $from.end()) [from, to] = [from - 1, to + 1];
  if (from === 0 && to === tr.doc.content.size) tr.replaceWith(0, to, schemaOf(tr.doc).nodes.paragraph.create());
  else tr.delete(from, to);
  joinLists(tr, from);
}

/** Puts `blocks` at `pos` in place of those of the range, and returns where the first one ends up. */
function replace(tr: Transaction, range: Range, pos: number, blocks: Node[]): number {
  const start = tr.steps.length;
  const at = put(tr, pos, blocks);
  const map = tr.mapping.slice(start);
  const before = tr.steps.length;
  cut(tr, { from: map.map(range.from, 1), to: map.map(range.to, -1) });
  return tr.mapping.slice(before).map(at, 1);
}

/** Where the text of a range is counted from: the first item, whether the range holds the list or only its items. */
const origin = (doc: Node, { from }: Range) => (isList(doc.nodeAt(from)!) ? from + 1 : from);

/** The cursor follows its block. */
function follow(tr: Transaction, old: Selection, { from, to }: Range, start: number, at: number) {
  if (old.from < from || old.to > to) return;
  const place = (pos: number) => Math.min(tr.doc.content.size, Math.max(0, pos - start + at));
  tr.setSelection(
    old instanceof NodeSelection
      ? NodeSelection.create(tr.doc, place(old.from))
      : TextSelection.between(tr.doc.resolve(place(old.anchor)), tr.doc.resolve(place(old.head))),
  );
}

/** Moves blocks to a place of the page or of a list. */
export function move(tr: Transaction, range: Range, pos: number): Transaction {
  if (pos >= range.from && pos <= range.to) return tr;
  const { selection } = tr;
  const start = origin(tr.doc, range);
  follow(tr, selection, range, start, replace(tr, range, pos, loose(tr.doc, range)));
  return tr;
}

/** The empty line that always ends the page is not a block to step over. */
export const lastPlace = ({ content, lastChild }: Node) =>
  content.size - (content.childCount > 1 && isEmptyLine(lastChild) ? lastChild!.nodeSize : 0);

/** The place one step up or down: over the neighbour, or out of the list. */
function next(doc: Node, { from, to }: Range, dir: 1 | -1): number | null {
  const $edge = doc.resolve(dir < 0 ? from : to);
  const neighbour = dir < 0 ? $edge.nodeBefore : $edge.nodeAfter;
  if (neighbour) return dir > 0 && !$edge.depth && to >= lastPlace(doc) ? null : $edge.pos + dir * neighbour.nodeSize;
  if (!$edge.depth) return null;
  const list = { from: $edge.before(), to: $edge.after() };
  const $list = doc.resolve(list.from);
  return $list.depth ? (dir < 0 ? $list.before() : $list.after()) : next(doc, list, dir);
}

/** Moves blocks one step. `false`: they are already at the end of the page. */
export function step(tr: Transaction, range: Range, dir: 1 | -1): boolean {
  const pos = next(tr.doc, range, dir);
  if (pos === null) return false;
  move(tr, range, pos);
  return true;
}

export function duplicate(tr: Transaction, range: Range): boolean {
  const { selection } = tr;
  const start = origin(tr.doc, range);
  follow(tr, selection, range, start, put(tr, range.to, loose(tr.doc, range)));
  return true;
}

export function remove(tr: Transaction, range: Range): boolean {
  cut(tr, range);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(range.from, tr.doc.content.size))));
  return true;
}

/**
 * Puts the cursor on an empty line under the blocks: a new item in a list. A block that is already empty is the one.
 */
export function addBelow(tr: Transaction, range: Range) {
  const node = tr.doc.nodeAt(range.from)!;
  let at = range.from;
  if (!isEmptyLine(node) && !(isItem(node) && node.childCount === 1 && !node.textContent)) {
    const { paragraph } = schemaOf(tr.doc).nodes;
    const { parent } = tr.doc.resolve(range.from);
    at = put(tr, range.to, [
      isItem(node) ? parent.copy(Fragment.from(node.type.create(null, paragraph.create()))) : paragraph.create(),
    ]);
  }
  tr.setSelection(TextSelection.create(tr.doc, textStart(tr.doc.nodeAt(at)!, at)));
}

const KINDS: Record<string, Kind> = {
  paragraph: 'text',
  bulletList: 'bullets',
  orderedList: 'numbers',
  taskList: 'tasks',
  blockquote: 'quote',
  codeBlock: 'code',
};

/** What the blocks are, when they are all the same and can become something else. */
export function kindOf(doc: Node, range: Range): Kind | null {
  const { parent } = doc.resolve(range.from);
  const kinds = nodesIn(doc, range).map((n) =>
    n.type.name === 'heading' ? (`heading${n.attrs.level}` as Kind) : KINDS[(isItem(n) ? parent : n).type.name],
  );
  return new Set(kinds).size === 1 ? (kinds[0] ?? null) : null;
}

/** Dividers have no text to turn into anything. */
export const canTurn = (doc: Node, range: Range) => nodesIn(doc, range).some((n) => n.type.name !== 'horizontalRule');

/** A line of text and what is nested under it, or a block that stays as it is. */
type Piece = { line: Node; under: Node[] } | Node;

const piecesOf = (n: Node): Piece[] => {
  if (isList(n)) return n.children.flatMap(piecesOf);
  if (isItem(n)) return [{ line: n.firstChild!, under: n.children.slice(1) }];
  if (n.type.name === 'blockquote') return n.children.flatMap((c) => (isList(c) ? [c] : piecesOf(c)));
  return n.isTextblock ? [{ line: n, under: [] }] : [n];
};

/** Lines of a code block are separated by "\n", those of other blocks by a line break. */
function lineIn(schema: PageSchema, line: Node, code: boolean): Fragment {
  if (code) {
    const text = line.textBetween(0, line.content.size, '\n', '\n');
    return text ? Fragment.from(schema.text(text)) : Fragment.empty;
  }
  if (!line.type.spec.code) return line.content;
  return Fragment.from(
    line.textContent
      .split('\n')
      .flatMap((text, i) => [...(i ? [schema.nodes.hardBreak.create()] : []), ...(text ? [schema.text(text)] : [])]),
  );
}

/** Turns blocks into another kind. Only them: the rest of their list stays a list. */
export function turnInto(tr: Transaction, range: Range, kind: Kind): boolean {
  const schema = schemaOf(tr.doc);
  const { nodes } = schema;
  if (kindOf(tr.doc, range) === kind) return true;
  const build = (line: Node, under: Node[]): Node[] => {
    const text = lineIn(schema, line, kind === 'code');
    const p = nodes.paragraph.create(null, text);
    if (kind === 'text') return [p, ...under];
    if (kind === 'code') return [nodes.codeBlock.create(null, text), ...under];
    if (kind === 'quote') return [nodes.blockquote.create(null, [p, ...under])];
    if (kind === 'bullets') return [nodes.bulletList.create(null, nodes.listItem.create(null, [p, ...under]))];
    if (kind === 'numbers') return [nodes.orderedList.create(null, nodes.listItem.create(null, [p, ...under]))];
    if (kind === 'tasks') return [nodes.taskList.create(null, nodes.taskItem.create(null, [p, ...under]))];
    return [nodes.heading.create({ level: Number(kind.at(-1)) }, text), ...under];
  };
  const out: Node[] = [];
  for (const piece of nodesIn(tr.doc, range).flatMap(piecesOf)) {
    for (const node of 'line' in piece ? build(piece.line, piece.under) : [piece]) {
      const last = out.at(-1);
      const same = last?.type === node.type;
      if (same && (isList(node) || node.type.name === 'blockquote'))
        out.push(out.pop()!.copy(last!.content.append(node.content)));
      else if (same && kind === 'code')
        out.push(
          node.type.create(
            last!.attrs,
            schema.text([...out.splice(-1), node].map((c) => c.textContent).join('\n') || ' '),
          ),
        );
      else out.push(node);
    }
  }
  const { head } = tr.selection;
  const old = textStart(tr.doc.nodeAt(range.from)!, range.from);
  const offset = head >= range.from && head <= range.to ? Math.max(0, head - old) : Infinity;
  const at = replace(tr, range, range.to, out);
  const node = tr.doc.nodeAt(at)!;
  const start = textStart(node, at);
  tr.setSelection(
    Selection.near(tr.doc.resolve(start + Math.min(offset, tr.doc.resolve(start).parent.content.size)), -1),
  );
  return true;
}

/** The "/" of a Japanese or Chinese keyboard counts too, and in these languages no space comes before it. */
export const findSlash: typeof findSuggestionMatch = (config) => {
  for (const char of '/／') {
    const match = findSuggestionMatch({ ...config, char, allowedPrefixes: null });
    if (!match) continue;
    const { $position } = config;
    const before = $position.parent.textBetween(0, match.range.from - $position.start(), '\n', '\n').at(-1);
    if (!before || /[\s\u3000-\u9fff\uff00-\uffef]/.test(before)) return match;
  }
  return null;
};
