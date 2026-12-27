import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EMOJI_SETS } from './emojis.ts';

const dir = new URL('../../../messages/', import.meta.url);
const locales = readdirSync(dir, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);
const chars = new Set(
  Object.values(EMOJI_SETS)
    .flat()
    .flatMap((g) => g.chars),
);
const groups = new Set(
  Object.values(EMOJI_SETS)
    .flat()
    .map((g) => g.key),
);

test('every emoji and group has a name in every translated language', () => {
  for (const locale of locales) {
    let file: string;
    try {
      file = readFileSync(new URL(`${locale}/emojis.json`, dir), 'utf8');
    } catch {
      continue; // Not translated yet: English is shown.
    }
    const { groups: names, ...words } = JSON.parse(file);
    assert.deepEqual(Object.keys(words).sort(), [...chars].sort(), locale);
    assert.deepEqual(Object.keys(names).sort(), [...groups].sort(), locale);
    for (const [char, text] of Object.entries<string>(words))
      assert.match(text, /^[^,]+(,[^,]+)?$/, `${locale} ${char}`);
  }
});
