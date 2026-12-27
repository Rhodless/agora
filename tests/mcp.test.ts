import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withMentions } from '../src/lib/mentions.ts';
import { pageFromMarkdown, pageText } from '../src/lib/server/page-markdown.ts';

test('mentions écrites en clair : agents, prénom, nom complet, homonymes et adresses laissées en texte', () => {
  const people = [{ id: 'claude', name: 'Claude' }, { id: 'u1', name: 'Hugo Martin' }, { id: 'u2', name: 'Léa Morel' }, { id: 'u3', name: 'Léa Martin' }];
  assert.equal(withMentions('@agents et @Claude, votre avis ? @Hugo Martin suit, @hugo aussi.', people), '<@agents> et <@claude>, votre avis ? <@u1> suit, <@u1> aussi.');
  assert.equal(withMentions('@Léa hésite, @Léa Martin non', people), '@Léa hésite, <@u3> non');
  assert.equal(withMentions('hugo@claude.fr, @claudette et <@claude>', people), 'hugo@claude.fr, @claudette et <@claude>');
});

test('markdown vers page : titres bornés à 3, listes, cases, liens sûrs, tableau à plat', () => {
  const nodes = pageFromMarkdown('#### Constat\n\nUn **fait** [ici](https://example.com) et [là](javascript:alert(1)).\n\n- [x] fait\n- [ ] à faire\n\n2. deux\n\n| a | b |\n|---|---|\n| 1 | 2 |');
  assert.deepEqual(nodes.map((n) => n.type), ['heading', 'paragraph', 'taskList', 'orderedList', 'paragraph', 'paragraph']);
  assert.equal(nodes[0].attrs?.level, 3);
  assert.deepEqual(nodes[2].content?.map((i) => i.attrs?.checked), [true, false]);
  assert.equal(nodes[3].attrs?.start, 2);
  assert.ok(!JSON.stringify(nodes).includes('javascript:'));
  assert.equal(pageText(nodes), 'Constat\nUn fait ici et là.\nfait\nà faire\ndeux\na | b\n1 | 2');
});
