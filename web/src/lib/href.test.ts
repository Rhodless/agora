import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toHref } from './href.ts';

test('what people type becomes an address', () => {
  for (const [typed, href] of <[string, string][]>[
    [' ada@example.com ', 'mailto:ada@example.com'],
    ['example.com/a?b=c@d', 'https://example.com/a?b=c@d'],
    ['localhost:3400/p/1', 'https://localhost:3400/p/1'],
    ['http://example.com', 'http://example.com'],
    ['mailto:ada@example.com', 'mailto:ada@example.com'],
    ['/p/1', '/p/1'],
    // Left as it is: the caller refuses it.
    ['javascript:alert(1)', 'javascript:alert(1)'],
    ['', ''],
  ]) assert.equal(toHref(typed), href);
});
