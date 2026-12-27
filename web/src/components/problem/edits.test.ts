import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { getSchema } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { changes, clashes, toRemote, type Values } from './edits.ts';

const start: Values = { title: 'T1', summary: 'S1', pros: 'p1', cons: '', compromise: '' };

test('only the changed fields of a solution are sent', () => {
  assert.deepEqual(changes({ start, v: { ...start, title: ' T2 ' } }), { title: 'T2' });
  assert.deepEqual(changes({ start, v: { ...start, pros: '- p1\n\n• p2' } }), { pros: ['p1', 'p2'] });
  assert.deepEqual(changes({ start, v: { ...start, summary: '' } }), { summary: '' });
  assert.deepEqual(changes({ start, v: start }), {});
});

test('a field changed on both sides is reported, not the others', () => {
  const v = { ...start, title: 'T2', summary: 'S2' };
  assert.deepEqual(clashes({ start, v }, { ...start, summary: 'S3', cons: 'c' }), ['summary']);
  assert.deepEqual(clashes({ start, v }, { ...start, summary: 'S2' }), []);
});

const schema = getSchema([StarterKit]);
const p = (text: string) => ({ type: 'paragraph', ...(text && { content: [{ type: 'text', text }] }) });
const doc = (...content: object[]) => ({ type: 'doc', content });
const ul = (...items: string[]) => ({
  type: 'bulletList',
  content: items.map((t) => ({ type: 'listItem', content: [p(t)] })),
});

test('a remote update leaves the cursor in its word', () => {
  const at = (body: object, pos: number) => {
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(body) });
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  };
  // Cursor after "Ada".
  const before = at(doc(p('Adam.')), 4);
  assert.equal(before.apply(toRemote(before, doc(p('Adam.'), p('Grace.')))).selection.from, 4);
  const above = before.apply(toRemote(before, doc(p('Grace.'), p('Adam.'))));
  assert.equal(above.selection.$from.parent.textContent, 'Adam.');
  assert.equal(above.selection.$from.parentOffset, 3);
});

test('a remote update always gives the document of the server', () => {
  const docs = [
    null,
    doc(p('')),
    doc(p('aaa')),
    doc(p('aaaa')),
    doc(p('a'), p('a')),
    doc(p('a'), p('a'), p('a')),
    doc(ul('a')),
    doc(ul('a', 'a')),
    doc(ul('a', 'b'), p('a')),
    doc(p('a'), { type: 'horizontalRule' }, p('b')),
    doc({ type: 'blockquote', content: [p('a'), ul('a')] }),
  ];
  const node = (b: object | null) => (b ? schema.nodeFromJSON(b) : schema.topNodeType.createAndFill()!);
  for (const a of docs) {
    for (const b of docs) {
      const state = EditorState.create({ schema, doc: node(a) });
      const next = state.apply(toRemote(state, b));
      assert.deepEqual(next.doc.toJSON(), node(b).toJSON());
      next.doc.check();
    }
  }
});
