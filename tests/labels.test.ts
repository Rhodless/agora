import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agoInSentence } from '../src/lib/labels.ts';

test('une date se lit dans une phrase', () => {
  const now = new Date(2026, 11, 27, 15, 0).getTime();
  const at = (day: number, hour: number, min = 0) => agoInSentence(new Date(2026, 11, day, hour, min).getTime(), now);
  assert.equal(at(27, 14, 48), 'il y a 12 min');
  assert.equal(at(27, 10), 'à 10:00');
  assert.equal(at(26, 10), 'hier');
  assert.match(at(23, 10), /^le 23 déc/);
});
