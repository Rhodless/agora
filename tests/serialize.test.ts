import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { JSONContent } from '@tiptap/core';
import { fromMarkdown as parse } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { fromMarkdown, toMarkdown } from '../src/components/chat/serialize.ts';

const t = (text: string, ...marks: string[]): JSONContent => (marks.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text });
const a = (text: string, href: string): JSONContent => ({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] });
const at = (id: string): JSONContent => ({ type: 'mention', attrs: { id, label: id.toUpperCase(), mentionSuggestionChar: '@' } });
const p = (...content: JSONContent[]): JSONContent => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });
const li = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
const ul = (...content: JSONContent[]): JSONContent => ({ type: 'bulletList', content });
const ol = (start: number, ...content: JSONContent[]): JSONContent => ({ type: 'orderedList', attrs: { start }, content });
const code = (text: string, language: string | null = null): JSONContent => ({ type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const back = (md: string) => fromMarkdown(md, (id) => id.toUpperCase());

function same(d: JSONContent, md?: string) {
  const out = toMarkdown(d);
  if (md !== undefined) assert.equal(out, md);
  assert.deepEqual(back(out), d, out);
}

test('texte simple : pas d’échappement inutile', () => {
  same(doc(p(t('Attention ! 2 * 3 = 6, snake_case, ~10 €, a < 3 & b (voir #12) - ok.'))), 'Attention ! 2 * 3 = 6, snake_case, ~10 €, a < 3 & b (voir #12) - ok.');
});

test('marques et mentions', () => {
  same(doc(p(at('claude'), t(' un '), t('gras', 'bold'), t(' et '), t('italique', 'italic'), t(' et '), t('a`b', 'code'))), '<@claude> un **gras** et _italique_ et ``a`b``');
  same(doc(p(t('l’'), { ...at('agents'), marks: [{ type: 'bold' }] }, t(' x'))));
  same(doc(p(at('a-_b_-c'), t(' et '), at('_x_'))), '<@a-_b_-c> et <@_x_>');
  same(doc(p(t('mi'), t('lie', 'italic'), t('u'))));
  assert.equal(toMarkdown(doc(p(t('a'), t(' b ', 'bold'), t('c')))), 'a **b** c');
});

test('ce qui est tapé littéralement le reste', () => {
  for (const s of ['*a* **b** _c_ `d` ~~e~~ ~f~', '# titre', '- puce', '+ puce', '1. un', '2) deux', '> cité', '---', '***', '___', '===', '```', '~~~', '[a](b)', '![a](b)', '[a]: b', '[^1]: b', '<b>x</b>', '<!-- x -->', '&amp; &#38;', '\\*', 'fin\\', '|-|-|', ':-', '<@claude>', '+33 6', 'a_ _b', '#tag'])
    same(doc(p(t('x')), p(t(s))));
  assert.ok(!toMarkdown(doc(p(t('<@claude>')))).includes('<@claude>'));
});

test('lignes, listes, code, liens', () => {
  same(doc(p(t('a')), p(t('b')), p(), p(t('c')), p(), p(), p(t('d'))), 'a\nb\n\nc\n\n\nd');
  same(doc(p(t('a')), ul(li(p(t('b')), p(t('b2')), ul(li(p(t('c'))))), li(p(t('d')))), p(t('e'))), 'a\n- b\n  b2\n  - c\n- d\n\ne');
  same(doc(p(t('a')), p(), ol(1, li(p(t('b')))), ol(5, li(p(t('c'))), li(p(t('d')))), ul(li(p(t('e')))), p(), ul(li(p(t('f')))), p(), p(t('g'))));
  same(doc(code('const a = `x`;\n\n  ```\n*b*', 'ts'), p(t('suite')), ul(li(p(t('x')), code('a\n\nb')))));
  same(doc(p(a('le site', 'https://example.com/a_b?x=1&y=2'), t(' et '), a('https://x.fr/_a_', 'https://x.fr/_a_'), t('.'))), '[le site](https://example.com/a_b?x=1&y=2) et <https://x.fr/_a_>.');
  assert.equal(toMarkdown(doc(p(t('voir https://x.fr/_a_b, puis')))), 'voir <https://x.fr/_a_b>, puis');
  assert.equal(toMarkdown(doc(p(), p(t('  ')), ul(li(p())))), '');
});

// Suites aléatoires reproductibles : le texte et les marques doivent survivre à l'aller-retour,
// et l'affichage (avec les extensions GFM) ne doit rien y voir de plus.
test('aller-retour aléatoire', () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 65521 % n;
  const bits = ['a', 'b', 'é', ' ', ' ', '*', '_', '`', '~', '[', ']', '(', ')', '!', '<', '>', '&', ';', '#', '-', '+', '1', '.', '\\', '|', ':', '👍', '«', '"', '=', '@', 'amp'];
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
  /** Un caractère par entrée, avec ses marques ; les espaces perdent les leurs, celles de bord sont retirées. */
  const flat = (line: JSONContent) => {
    const chars = (line.content ?? []).flatMap((n) => {
      const marks = (n.marks ?? []).map((m) => m.type).sort().join();
      return n.type === 'mention' ? [`@${n.attrs!.id}|${marks}`] : [...n.text!].map((c) => (/\s/.test(c) && marks !== 'code' ? ' ' : `${c}|${marks}`));
    });
    while (chars[0] === ' ') chars.shift();
    while (chars.at(-1) === ' ') chars.pop();
    return chars.join('');
  };
  const rendered = (n: { type: string; value?: string; id?: string; children?: unknown[] }): string => {
    assert.ok(['root', 'paragraph', 'text', 'strong', 'emphasis', 'inlineCode', 'link'].includes(n.type), n.type);
    return n.value ?? (n.children as (typeof n)[]).map(rendered).join('');
  };
  for (let i = 0; i < 20000; i++) {
    const d = doc(...Array.from({ length: 1 + rnd(3) }, () => {
      const runs = Array.from({ length: 1 + rnd(4) }, run);
      // ProseMirror fusionne deux codes voisins : le document ne peut pas les contenir séparés.
      return p(...runs.filter((n, j) => n.marks?.[0].type !== 'code' || runs[j - 1]?.marks?.[0].type !== 'code'));
    }));
    const md = toMarkdown(d);
    const lines = d.content!.map(flat).filter(Boolean);
    assert.deepEqual(back(md).content!.map(flat).filter(Boolean), lines, JSON.stringify(md));
    const tree = parse(md, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
    rendered(tree as never);
  }
});
