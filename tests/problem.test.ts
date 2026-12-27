import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { getSchema } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import { changes, clashes, toRemote, type Values } from '../src/components/problem/edits.ts';

const start: Values = { title: 'T1', summary: 'S1', pros: 'p1', cons: '', compromise: '' };

test('seuls les champs modifiés d’une solution partent', () => {
  assert.deepEqual(changes({ start, v: { ...start, title: ' T2 ' } }), { title: 'T2' });
  assert.deepEqual(changes({ start, v: { ...start, pros: '- p1\n\n• p2' } }), { pros: ['p1', 'p2'] });
  assert.deepEqual(changes({ start, v: { ...start, summary: '' } }), { summary: '' });
  assert.deepEqual(changes({ start, v: start }), {});
});

test('un champ changé des deux côtés est signalé, pas les autres', () => {
  const v = { ...start, title: 'T2', summary: 'S2' };
  assert.deepEqual(clashes({ start, v }, { ...start, summary: 'S3', cons: 'c' }), ['summary']);
  assert.deepEqual(clashes({ start, v }, { ...start, summary: 'S2' }), []);
});

const schema = getSchema([StarterKit]);
const p = (text: string) => ({ type: 'paragraph', ...(text && { content: [{ type: 'text', text }] }) });
const doc = (...content: object[]) => ({ type: 'doc', content });
const ul = (...items: string[]) => ({ type: 'bulletList', content: items.map((t) => ({ type: 'listItem', content: [p(t)] })) });

test('une mise à jour distante laisse le curseur dans son mot', () => {
  const at = (body: object, pos: number) => {
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(body) });
    return state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  };
  // Curseur après « Hug ».
  const before = at(doc(p('Hugo.')), 4);
  assert.equal(before.apply(toRemote(before, doc(p('Hugo.'), p('Alexandre.')))).selection.from, 4);
  const above = before.apply(toRemote(before, doc(p('Alexandre.'), p('Hugo.'))));
  assert.equal(above.selection.$from.parent.textContent, 'Hugo.');
  assert.equal(above.selection.$from.parentOffset, 3);
});

test('une mise à jour distante donne toujours le document du serveur', () => {
  const docs = [null, doc(p('')), doc(p('aaa')), doc(p('aaaa')), doc(p('a'), p('a')), doc(p('a'), p('a'), p('a')), doc(ul('a')), doc(ul('a', 'a')), doc(ul('a', 'b'), p('a')), doc(p('a'), { type: 'horizontalRule' }, p('b')), doc({ type: 'blockquote', content: [p('a'), ul('a')] })];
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
