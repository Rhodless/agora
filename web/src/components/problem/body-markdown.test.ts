import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TaskItem } from '@tiptap/extension-task-item';
import { TaskList } from '@tiptap/extension-task-list';
import type { Node } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { getSchema } from '@tiptap/react';
import { StarterKit } from '@tiptap/starter-kit';
import type { PageSchema } from './blocks-move.ts';
import { blocksOf, sliceOf } from './body-markdown.ts';

const schema = getSchema([StarterKit, TaskList, TaskItem.configure({ nested: true })]) as PageSchema;
const pasted = (md: string, into = '') => {
  const paragraph = schema.nodes.paragraph.create(null, into ? schema.text(into) : null);
  const state = EditorState.create({ schema, doc: schema.nodes.doc.create(null, paragraph) });
  const { tr } = state;
  tr.setSelection(TextSelection.create(tr.doc, 1 + into.length)).replaceSelection(sliceOf(schema, md)!);
  tr.doc.check();
  return tr.doc.children.map((n: Node) => `${n.type.name}: ${n.textBetween(0, n.content.size, ' | ', '/')}`);
};

test('markdown pasted in a page becomes its blocks', () => {
  assert.deepEqual(pasted('## Plan\n\n- first\n- second\n\n```ts\nlet a = 1;\n```\n\n> said\n\n---\n\nThe **end**'), [
    'heading: Plan',
    'bulletList: first | second',
    'codeBlock: let a = 1;',
    'blockquote: said',
    'horizontalRule: ',
    'paragraph: The end',
  ]);
  assert.deepEqual(pasted('- [x] done\n- [ ] to do'), ['taskList: done | to do']);
  assert.deepEqual(pasted('- one\n  - under\n- [ ] two'), ['bulletList: one | under', 'taskList: two']);
  assert.deepEqual(pasted('- ```\n  code\n  ```'), ['bulletList:  | code']);
  assert.deepEqual(pasted('| a | b |\n|---|---|\n| 1 | **2** |'), ['paragraph: a | b', 'paragraph: 1 | 2']);
  assert.deepEqual(pasted('3. three\n4. four', 'Before '), ['paragraph: Before ', 'orderedList: three | four']);
  assert.equal(blocksOf('3. three')?.[0]?.attrs?.start, 3);
});

test('plain text is left to the editor', () => {
  for (const text of ['Hello', 'a - b\n#tag', '2 * 3 * 4', 'one\ntwo', '-5 degrees'])
    assert.equal(blocksOf(text), null, text);
});

test('an address that runs something is not a link', () => {
  const text = JSON.stringify(blocksOf('- [x](javascript:alert(1)) [y](https://a.b)'));
  assert.equal(text.match(/"link"/g)!.length, 1);
  assert.ok(text.includes('javascript:alert(1)') && !text.includes('"href":"javascript'));
});
