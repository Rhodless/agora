import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highlight } from './highlight.ts';
import { readPrefs } from './prefs.ts';

test('le surlignage ignore accents et casse sans décaler le texte', () => {
  assert.deepEqual(highlight('😀 Décidé hier', 'decide').map((p) => [p.text, p.hit]), [['😀 ', false], ['Décidé', true], [' hier', false]]);
  assert.equal(highlight('l’été, l’hiver', "l' hiver").map((p) => p.text).join(''), 'l’été, l’hiver');
  assert.deepEqual(highlight('', 'a'), []);
});

test('un cookie abîmé donne les préférences par défaut', () => {
  assert.deepEqual(readPrefs('{'), { width: 248, open: true, closed: [] });
  assert.deepEqual(readPrefs('{"width":999,"open":false,"closed":["favoris",1]}'), { width: 360, open: false, closed: ['favoris'] });
});
