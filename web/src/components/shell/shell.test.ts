import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highlight } from './highlight.ts';
import { readPrefs } from './prefs.ts';

test('highlighting ignores accents and case without shifting the text', () => {
  assert.deepEqual(
    highlight('😀 Décidé hier', 'decide').map((p) => [p.text, p.hit]),
    [
      ['😀 ', false],
      ['Décidé', true],
      [' hier', false],
    ],
  );
  assert.equal(
    highlight('l’été, l’hiver', "l' hiver")
      .map((p) => p.text)
      .join(''),
    'l’été, l’hiver',
  );
  assert.deepEqual(
    highlight('価格を決める', '決').map((p) => [p.text, p.hit]),
    [
      ['価格を', false],
      ['決', true],
      ['める', false],
    ],
  );
  assert.deepEqual(
    highlight('Cœur du sujet', 'coeur').map((p) => [p.text, p.hit]),
    [
      ['Cœur', true],
      [' du sujet', false],
    ],
  );
  assert.deepEqual(
    highlight('Un cœur', 'oe').map((p) => [p.text, p.hit]),
    [
      ['Un c', false],
      ['œ', true],
      ['ur', false],
    ],
  );
  assert.deepEqual(highlight('', 'a'), []);
});

test('damaged preferences give the defaults', () => {
  assert.deepEqual(readPrefs(null), { width: 248, open: true, closed: [] });
  assert.deepEqual(readPrefs({ width: 999, open: false, closed: ['favorites', 1] as string[] }), {
    width: 360,
    open: false,
    closed: ['favorites'],
  });
});
