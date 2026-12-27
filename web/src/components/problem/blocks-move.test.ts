import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import type { Node } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { getSchema } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import {
  addBelow,
  blocksAt,
  duplicate,
  findSlash,
  type Kind,
  move,
  type PageSchema,
  type Range,
  remove,
  step,
  turnInto,
} from './blocks-move.ts';

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true })]) as PageSchema;
const { nodes } = schema;
type Block = Node | string;
const line = (b: Block) => (typeof b === 'string' ? nodes.paragraph.create(null, b ? schema.text(b) : null) : b);
const doc = (...blocks: Block[]) => nodes.doc.create(null, blocks.map(line));
const h = (text: string) => nodes.heading.create({ level: 1 }, schema.text(text));
const quote = (...blocks: Block[]) => nodes.blockquote.create(null, blocks.map(line));
const code = (text: string) => nodes.codeBlock.create(null, schema.text(text));
const list =
  (type: 'bulletList' | 'orderedList' | 'taskList') =>
  (...items: (Block | Block[])[]) =>
    nodes[type].create(
      null,
      items.map((i) =>
        nodes[type === 'taskList' ? 'taskItem' : 'listItem'].create(
          null,
          [i].flat().map((b) => line(b as Block)),
        ),
      ),
    );
const [ul, ol, todo] = [list('bulletList'), list('orderedList'), list('taskList')];

/** "- a", "# a"… : a page in one string, nested blocks between brackets. */
const show = (n: Node): string => {
  const inside = n.children.map(show).join(' ');
  const sign = {
    heading: '#',
    bulletList: 'ul',
    orderedList: 'ol',
    taskList: 'todo',
    blockquote: '>',
    codeBlock: 'code',
    horizontalRule: '--',
  }[n.type.name];
  if (n.isText) return n.text!;
  if (n.type.name === 'doc') return inside;
  if (n.type.name === 'hardBreak') return '/';
  return sign ? `${sign}[${inside}]` : n.type.name === 'paragraph' ? inside || '_' : `(${inside})`;
};
const at = (d: Node, text: string) => {
  let found = -1;
  d.descendants(
    (n, pos) => void (found < 0 && n.isText && n.text!.includes(text) && (found = pos + n.text!.indexOf(text))),
  );
  return found;
};
/** Runs a change on the block that holds `text`, the cursor one letter inside. */
const run = (d: Node, text: string, change: (tr: Transaction, range: Range) => unknown) => {
  let state = EditorState.create({ schema, doc: d });
  state = state.apply(state.tr.setSelection(TextSelection.create(d, at(d, text) + 1)));
  const { tr } = state;
  change(tr, blocksAt(state.selection)!);
  tr.doc.check();
  return tr;
};
const placeOf = (d: Node, text: string, side: 'from' | 'to') => blocksAt(TextSelection.create(d, at(d, text)))![side];

test('a block is moved up and down, in and out of its list', () => {
  const up = (d: Node, text: string) => show(run(d, text, (tr, r) => step(tr, r, -1)).doc);
  const down = (d: Node, text: string) => show(run(d, text, (tr, r) => step(tr, r, 1)).doc);
  assert.equal(up(doc('aa', 'bb'), 'bb'), 'bb aa');
  assert.equal(down(doc('aa', 'bb'), 'aa'), 'bb aa');
  assert.equal(up(doc('aa', 'bb'), 'aa'), 'aa bb');
  assert.equal(down(doc('aa', 'bb', ''), 'bb'), 'aa bb _');
  assert.equal(up(doc(ul('aa', 'bb')), 'bb'), 'ul[(bb) (aa)]');
  assert.equal(up(doc('zz', ul('aa', 'bb')), 'aa'), 'ul[(aa)] zz ul[(bb)]');
  assert.equal(up(doc(ul(['aa', ul('bb')], 'cc')), 'bb'), 'ul[(bb) (aa) (cc)]');
  assert.equal(down(doc(ul('aa'), 'zz', ul('bb')), 'aa'), 'zz ul[(aa) (bb)]');
});

test('blocks are dropped anywhere', () => {
  const drop = (d: Node, text: string, on: string, side: 'from' | 'to') =>
    show(run(d, text, (tr, r) => move(tr, r, placeOf(d, on, side))).doc);
  assert.equal(drop(doc(h('hh'), ul('aa', 'bb')), 'hh', 'aa', 'to'), 'ul[(aa)] #[hh] ul[(bb)]');
  assert.equal(drop(doc(h('hh'), ul('aa', 'bb')), 'hh', 'aa', 'from'), '#[hh] ul[(aa) (bb)]');
  assert.equal(drop(doc(ul('aa', 'bb'), todo('cc')), 'bb', 'cc', 'to'), 'ul[(aa)] todo[(cc)] ul[(bb)]');
  assert.equal(drop(doc(ul('aa'), 'zz'), 'aa', 'zz', 'to'), 'zz ul[(aa)]');
  assert.equal(drop(doc(ul('aa'), 'zz', ul('bb')), 'zz', 'bb', 'to'), 'ul[(aa) (bb)] zz');
  assert.equal(drop(doc(ul(['aa', ul('bb')])), 'aa', 'bb', 'to'), 'ul[(aa ul[(bb)])]');
});

test('the cursor stays in the block that moves', () => {
  const d = doc('zz', ul('aa', 'bbbb'), 'yy');
  for (const change of [
    (tr: Transaction, r: Range) => step(tr, r, -1),
    (tr: Transaction, r: Range) => step(tr, r, 1),
    duplicate,
  ]) {
    const { selection } = run(d, 'bbbb', change);
    assert.equal(selection.$from.parent.textContent, 'bbbb');
    assert.equal(selection.$from.parentOffset, 1);
  }
});

test('blocks are copied and deleted', () => {
  const cut = (d: Node, text: string) => show(run(d, text, remove).doc);
  assert.equal(show(run(doc(ul(['aa', ul('bb')])), 'aa', duplicate).doc), 'ul[(aa ul[(bb)]) (aa ul[(bb)])]');
  assert.equal(show(run(doc(quote('aa'), 'bb'), 'aa', duplicate).doc), '>[aa] >[aa] bb');
  assert.equal(cut(doc('aa'), 'aa'), '_');
  assert.equal(cut(doc('zz', ul('aa')), 'aa'), 'zz');
  assert.equal(cut(doc(ul(['aa', ul('bb')])), 'bb'), 'ul[(aa)]');
});

test('"+" adds a line, or a new item in a list', () => {
  const add = (d: Node, text: string) => {
    const { doc: next, selection } = run(d, text, addBelow);
    assert.equal(selection.$from.parent.content.size, 0);
    return show(next);
  };
  assert.equal(add(doc('aa', 'bb'), 'aa'), 'aa _ bb');
  assert.equal(add(doc(ul('aa', 'bb')), 'aa'), 'ul[(aa) (_) (bb)]');
  assert.equal(add(doc(quote('aa')), 'aa'), '>[aa] _');
  assert.equal(add(doc(todo('aa')), 'aa'), 'todo[(aa) (_)]');
});

test('a block turns into any other, and nothing is lost', () => {
  const turn = (d: Node, text: string, kind: Kind) => show(run(d, text, (tr, r) => turnInto(tr, r, kind)).doc);
  assert.equal(turn(doc('aa', 'bb'), 'aa', 'heading1'), '#[aa] bb');
  assert.equal(turn(doc(ul('aa', 'bb', 'cc')), 'bb', 'heading1'), 'ul[(aa)] #[bb] ul[(cc)]');
  assert.equal(turn(doc(ul('aa', 'bb')), 'aa', 'tasks'), 'todo[(aa)] ul[(bb)]');
  assert.equal(turn(doc(ul('aa'), 'bb'), 'bb', 'bullets'), 'ul[(aa) (bb)]');
  assert.equal(turn(doc(ul(['aa', ul('bb')])), 'aa', 'text'), 'aa ul[(bb)]');
  assert.equal(turn(doc(quote('aa', 'bb')), 'aa', 'numbers'), 'ol[(aa) (bb)]');
  assert.equal(turn(doc(code('aa\nbb')), 'aa', 'text'), 'aa / bb');
  assert.equal(turn(doc(h('aa')), 'aa', 'code'), 'code[aa]');
  assert.equal(turn(doc(ol('aa')), 'aa', 'numbers'), 'ol[(aa)]');
});

test('several blocks turn together', () => {
  const d = doc('aa', h('bb'), 'cc');
  const state = EditorState.create({ schema, doc: d });
  const range = blocksAt(TextSelection.create(d, 1, at(d, 'bb') + 1))!;
  const turn = (kind: Kind) => {
    const { tr } = state;
    turnInto(tr, range, kind);
    tr.doc.check();
    return show(tr.doc);
  };
  assert.equal(turn('bullets'), 'ul[(aa) (bb)] cc');
  assert.equal(turn('code'), 'code[aa\nbb] cc');
  assert.equal(turn('quote'), '>[aa bb] cc');
});

test('"/" opens the menu at the start of a word, and anywhere in Japanese', () => {
  const query = (text: string) => {
    const $position = doc(text).resolve(1 + text.length);
    const config = { char: '/', allowSpaces: true, allowToIncludeChar: false, allowedPrefixes: [' '] };
    return findSlash({ ...config, startOfLine: false, $position })?.query;
  };
  assert.deepEqual(['/', 'Call /h1', '課題／みだし', '課題。/'].map(query), ['', 'h1', 'みだし', '']);
  assert.deepEqual(['and/or', 'https:/', '12/', 'plain'].map(query), [undefined, undefined, undefined, undefined]);
});
