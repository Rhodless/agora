import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initials, tile } from './people';

test('two letters at most, from the first name and the last', () => {
  for (const [name, letters] of [
    ['Ada Lovelace', 'AL'],
    ['  ada ', 'A'],
    ['Jean-Paul van der Berg', 'JB'],
    ['Zoé (ops)', 'ZO'],
    ['李雷', '李'],
    ['🦊', '?'],
    ['', '?'],
  ])
    assert.equal(initials(name!), letters);
});

test('someone keeps the same colour, and people do not all have the same one', () => {
  assert.equal(tile('a1b2'), tile('a1b2'));
  assert.ok(new Set(['ada', 'bob', 'cleo', 'dan', 'eve', 'finn'].map(tile)).size > 2);
});
