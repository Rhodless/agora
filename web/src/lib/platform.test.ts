import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isComposing } from './platform.ts';

test('a key that composes a character is not a command, in every browser', () => {
  assert.equal(isComposing({ isComposing: true, keyCode: 13 }), true);
  // Safari: the composition is already over, only the code tells.
  assert.equal(isComposing({ nativeEvent: { isComposing: false, keyCode: 229 } }), true);
  assert.equal(isComposing({ nativeEvent: { isComposing: false, keyCode: 13 } }), false);
});
