import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JSONContent } from '@tiptap/react';
import { fromMarkdown as parse } from 'mdast-util-from-markdown';
import remarkGfm from 'remark-gfm';
import { fromMarkdown, isKnotted, nbsp, plainText, shallow, toMarkdown } from './serialize.ts';

const t = (text: string, ...marks: string[]): JSONContent =>
  marks.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text };
const a = (text: string, href: string): JSONContent => ({
  type: 'text',
  text,
  marks: [{ type: 'link', attrs: { href } }],
});
const at = (id: string): JSONContent => ({
  type: 'mention',
  attrs: { id, label: id.toUpperCase(), mentionSuggestionChar: '@' },
});
const p = (...content: JSONContent[]): JSONContent =>
  content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
const li = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
const ul = (...content: JSONContent[]): JSONContent => ({ type: 'bulletList', content });
const ol = (start: number, ...content: JSONContent[]): JSONContent => ({
  type: 'orderedList',
  attrs: { start },
  content,
});
const code = (text: string, language: string | null = null): JSONContent => ({
  type: 'codeBlock',
  attrs: { language },
  content: [{ type: 'text', text }],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const back = (md: string) => fromMarkdown(md, (id) => id.toUpperCase());

function same(d: JSONContent, md?: string) {
  const out = toMarkdown(d);
  if (md !== undefined) assert.equal(out, md);
  assert.deepEqual(back(out), d, out);
}

test('plain text: no useless escape', () => {
  same(
    doc(p(t('Careful! 2 * 3 = 6, snake_case, ~10 €, a < 3 & b (see #12) - ok.'))),
    'Careful! 2 * 3 = 6, snake_case, ~10 €, a < 3 & b (see #12) - ok.',
  );
});

test('marks and mentions', () => {
  same(
    doc(
      p(at('claude'), t(' some '), t('bold', 'bold'), t(' and '), t('italic', 'italic'), t(' and '), t('a`b', 'code')),
    ),
    '<@claude> some **bold** and _italic_ and ``a`b``',
  );
  same(doc(p(t('l’'), { ...at('agents'), marks: [{ type: 'bold' }] }, t(' x'))));
  same(doc(p(at('a-_b_-c'), t(' and '), at('_x_'))), '<@a-_b_-c> and <@_x_>');
  same(doc(p(t('mi'), t('lie', 'italic'), t('u'))));
  assert.equal(toMarkdown(doc(p(t('a'), t(' b ', 'bold'), t('c')))), 'a **b** c');
});

test('what is typed literally stays literal', () => {
  for (const s of [
    '*a* **b** _c_ `d` ~~e~~ ~f~',
    '# title',
    '- item',
    '+ item',
    '1. one',
    '2) two',
    '> quote',
    '---',
    '***',
    '___',
    '===',
    '```',
    '~~~',
    '[a](b)',
    '![a](b)',
    '[a]: b',
    '[^1]: b',
    '<b>x</b>',
    '<!-- x -->',
    '&amp; &#38;',
    '\\*',
    'end\\',
    '|-|-|',
    ':-',
    '<@claude>',
    '+33 6',
    'a_ _b',
    '#tag',
  ])
    same(doc(p(t('x')), p(t(s))));
  assert.ok(!toMarkdown(doc(p(t('<@claude>')))).includes('<@claude>'));
});

test('lines, lists, code, links', () => {
  same(doc(p(t('a')), p(t('b')), p(), p(t('c')), p(), p(), p(t('d'))), 'a\nb\n\nc\n\n\nd');
  same(
    doc(p(t('a')), ul(li(p(t('b')), p(t('b2')), ul(li(p(t('c'))))), li(p(t('d')))), p(t('e'))),
    'a\n- b\n  b2\n  - c\n- d\n\ne',
  );
  same(
    doc(
      p(t('a')),
      p(),
      ol(1, li(p(t('b')))),
      ol(5, li(p(t('c'))), li(p(t('d')))),
      ul(li(p(t('e')))),
      p(),
      ul(li(p(t('f')))),
      p(),
      p(t('g')),
    ),
  );
  same(doc(code('const a = `x`;\n\n  ```\n*b*', 'ts'), p(t('next')), ul(li(p(t('x')), code('a\n\nb')))));
  same(
    doc(
      p(
        a('the site', 'https://example.org/a_b?x=1&y=2'),
        t(' and '),
        a('https://x.fr/_a_', 'https://x.fr/_a_'),
        t('.'),
      ),
    ),
    '[the site](https://example.org/a_b?x=1&y=2) and <https://x.fr/_a_>.',
  );
  assert.equal(toMarkdown(doc(p(t('see https://x.fr/_a_b, then')))), 'see <https://x.fr/_a_b>, then');
  same(
    doc(p(t('(see '), a('https://x.fr/Agora_(city)', 'https://x.fr/Agora_(city)'), t(').'))),
    '(see <https://x.fr/Agora_(city)>).',
  );
  assert.equal(toMarkdown(doc(p(t('(https://x.fr/(a)), https://x.fr/b)')))), '(<https://x.fr/(a)>), <https://x.fr/b>)');
  assert.equal(toMarkdown(doc(p(), p(t('  ')), ul(li(p())))), '');
});

test('plain text: what people read, without marks or escapes', () => {
  const plain = (md: string) => plainText(md, (id) => ({ u1: 'Ada', agents: 'Agents' })[id]);
  const typed = 'See https://a.fr/b_c and 2 * 3 [note] ~x <script> <@u1> **x**';
  assert.equal(plain(toMarkdown(doc(p(t(typed))))), typed);
  assert.equal(
    plain('<@u1> and <@agents>, <@gone>, **bold** _italic_ `a*b*` [the site](https://a.fr)'),
    '@Ada and @Agents, @?, bold italic a*b* the site',
  );
  assert.equal(
    plain('# Title\n\na\nb\n- one\n  - two\n- three\n\n3. x\n4. y\n\n> quote\n\n```ts\nconst a = 1;\n```'),
    'Title\n\na\nb\n- one\n  - two\n- three\n\n3. x\n4. y\n\nquote\n\nconst a = 1;',
  );
  assert.equal(plain(''), '');
});

test('non-breaking spaces, in French only', () => {
  assert.equal(
    nbsp('à 9 h 30, 9h 30, 100 % et 12 € : « oui » ? non !', 'fr').replaceAll('\u00a0', '_'),
    'à 9_h_30, 9h_30, 100_% et 12_€_: «_oui_»_? non_!',
  );
  assert.equal(
    nbsp('de 5 400 à 7 200 $, 2 000 $/mois, 1 234 567 £', 'fr').replaceAll('\u00a0', '_'),
    'de 5_400 à 7_200_$, 2_000_$/mois, 1_234_567_£',
  );
  for (const s of ['en 2024 300 dossiers', '12 3456', '3 hommes', '3 hélas', 'a :b', 'x h 30'])
    assert.equal(nbsp(s, 'fr'), s);
  assert.equal(nbsp('100 % : yes ?', 'en'), '100 % : yes ?');
});

test('a message nested thousands of times stays readable, and never takes the page down', () => {
  const depth = (n: { children?: unknown[] }): number =>
    1 + Math.max(0, ...((n.children ?? []) as (typeof n)[]).map(depth));
  const deep = `${'*a _b '.repeat(1600)}x${'_ *'.repeat(1600)}`;
  assert.ok(depth(shallow(parse(deep), deep)) <= 32);
  for (const md of [
    deep,
    `${'>'.repeat(90)} hi`,
    `${'>'.repeat(20_000)} hi`,
    `${'1. '.repeat(6000)}hi`,
    `${'*'.repeat(9000)}hi${'*'.repeat(9000)}`,
  ]) {
    assert.ok(plainText(md, () => undefined));
    assert.ok(back(md).content!.length);
  }
  // Rules and nested lists people really write are read as markdown.
  for (const md of ['-'.repeat(300), '*'.repeat(300), `${'>'.repeat(20)} hi`, '- a\n'.repeat(300)])
    assert.ok(!isKnotted(md));
});

// What the display adds to the parser.
const gfm: { micromarkExtensions?: never[]; fromMarkdownExtensions?: never[] } = {};
(remarkGfm as (this: unknown) => void).call({ data: () => gfm });

// Reproducible random runs: text and marks must survive the round trip, and the display (with the
// GFM extensions) must not see anything more in them. `FUZZ=20000` looks further.
test('random round trip', () => {
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 65521) % n;
  const bits = [
    'a',
    'b',
    'é',
    ' ',
    ' ',
    '*',
    '_',
    '`',
    '~',
    '[',
    ']',
    '(',
    ')',
    '!',
    '<',
    '>',
    '&',
    ';',
    '#',
    '-',
    '+',
    '1',
    '.',
    '\\',
    '|',
    ':',
    '👍',
    '«',
    '"',
    '=',
    '@',
    'amp',
  ];
  const word = () => Array.from({ length: 1 + rnd(5) }, () => bits[rnd(bits.length)]).join('');
  const run = (): JSONContent => {
    if (rnd(9) === 0) return at('claude');
    if (rnd(9) === 0) return t(word(), 'code');
    const marks: NonNullable<JSONContent['marks']> = [];
    if (rnd(6) === 0) marks.push({ type: 'link', attrs: { href: 'https://x.fr/a' } });
    if (rnd(3) === 0) marks.push({ type: 'bold' });
    if (rnd(3) === 0) marks.push({ type: 'italic' });
    return marks.length ? { type: 'text', text: word(), marks } : t(word());
  };
  /** One character per entry, with its marks; spaces lose theirs, and those at the edges are removed. */
  const flat = (line: JSONContent) => {
    const chars = (line.content ?? []).flatMap((n) => {
      const marks = (n.marks ?? [])
        .map((m) => m.type)
        .sort()
        .join();
      return n.type === 'mention'
        ? [`@${n.attrs!.id}|${marks}`]
        : [...n.text!].map((c) => (/\s/.test(c) && marks !== 'code' ? ' ' : `${c}|${marks}`));
    });
    while (chars[0] === ' ') chars.shift();
    while (chars.at(-1) === ' ') chars.pop();
    return chars.join('');
  };
  const rendered = (n: { type: string; value?: string; id?: string; children?: unknown[] }): string => {
    assert.ok(['root', 'paragraph', 'text', 'strong', 'emphasis', 'inlineCode', 'link'].includes(n.type), n.type);
    return n.value ?? (n.children as (typeof n)[]).map(rendered).join('');
  };
  for (let i = 0; i < Number(process.env.FUZZ ?? 2000); i++) {
    const d = doc(
      ...Array.from({ length: 1 + rnd(3) }, () => {
        const runs = Array.from({ length: 1 + rnd(4) }, run);
        // ProseMirror merges two neighbouring code marks: the document cannot hold them apart.
        return p(...runs.filter((n, j) => n.marks?.[0]?.type !== 'code' || runs[j - 1]?.marks?.[0]?.type !== 'code'));
      }),
    );
    const md = toMarkdown(d);
    const lines = d.content!.map(flat).filter(Boolean);
    assert.deepEqual(back(md).content!.map(flat).filter(Boolean), lines, JSON.stringify(md));
    const tree = parse(md, { extensions: gfm.micromarkExtensions, mdastExtensions: gfm.fromMarkdownExtensions });
    rendered(tree as never);
  }
});
