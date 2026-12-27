// Compares every translation with English: same files, same keys, same ICU arguments, no empty text. `bun run i18n`.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
// The parser the app itself uses, through use-intl.
const chain = ['use-intl', 'intl-messageformat', '@formatjs/icu-messageformat-parser'];
const require = chain
  .slice(0, -1)
  .reduce((from, name) => createRequire(from.resolve(name)), createRequire(import.meta.url));
const { parse, TYPE } = require(chain.at(-1));

const read = (path) => readFileSync(new URL(path, root), 'utf8');
// `Locale` comes from the Rust contract: a language added there must be translated here.
const locales = [
  ...read('src/lib/types.gen.ts')
    .match(/export type Locale = ([^;]+);/)[1]
    .matchAll(/"([\w-]+)"/g),
].map((m) => m[1]);
const files = readdirSync(new URL('messages/en/', root))
  .filter((f) => f.endsWith('.json'))
  .sort();

/** "status.open" → text, for a whole file. */
const flat = (tree, prefix = '') =>
  Object.entries(tree).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flat(v, `${prefix}${k}.`) : [[prefix + k, v]],
  );

/**
 * Arguments of a message: names, kinds, choices of a `select`, tags. Plural forms differ between languages, so they are
 * not compared.
 */
function args(text) {
  const found = new Set();
  const walk = (nodes) =>
    nodes.forEach((n) => {
      if (n.type === TYPE.literal || n.type === TYPE.pound) return;
      const kind = Object.keys(TYPE).find((k) => TYPE[k] === n.type);
      if (n.type === TYPE.tag) found.add(`<${n.value}>`);
      else
        found.add(
          `{${n.value}${kind === 'argument' ? '' : `, ${kind}`}${n.type === TYPE.select ? `: ${Object.keys(n.options).sort().join('/')}` : ''}}`,
        );
      if (n.options) Object.values(n.options).forEach((o) => walk(o.value));
      if (n.children) walk(n.children);
    });
  walk(parse(text));
  return found;
}

const problems = {};
let count = 0;
const say = (locale, file, line) => {
  count++;
  ((problems[locale] ??= {})[file] ??= []).push(line);
};

function load(locale, file) {
  let raw;
  try {
    raw = read(`messages/${locale}/${file}`);
  } catch {
    return say(locale, file, 'missing file');
  }
  try {
    return new Map(flat(JSON.parse(raw)));
  } catch (e) {
    return say(locale, file, `not valid JSON: ${e.message}`);
  }
}

function argsOf(locale, file, key, text) {
  if (typeof text !== 'string') return say(locale, file, `${key}: must be a text`);
  if (!text.trim()) return say(locale, file, `${key}: empty`);
  try {
    return args(text);
  } catch (e) {
    return say(locale, file, `${key}: not valid ICU (${e.message}): ${text}`);
  }
}

let keys = 0;
for (const file of files) {
  const en = load('en', file);
  if (!en) continue;
  keys += en.size;
  const expected = new Map([...en].map(([k, v]) => [k, argsOf('en', file, k, v)]));
  for (const locale of locales.filter((l) => l !== 'en')) {
    const own = load(locale, file);
    if (!own) continue;
    for (const [key, want] of expected) {
      if (!own.has(key)) say(locale, file, `${key}: missing, "${en.get(key)}" in English`);
      else {
        // French puts a no-break space inside its quotes and before : ; ? !, or they start a line alone.
        if (locale === 'fr' && /« |[\p{L}\d})»] [:;?!»]/u.test(own.get(key)))
          say(locale, file, `${key}: needs a no-break space`);
        const got = argsOf(locale, file, key, own.get(key));
        if (!want || !got) continue;
        const lost = [...want].filter((a) => !got.has(a));
        const extra = [...got].filter((a) => !want.has(a));
        if (lost.length) say(locale, file, `${key}: lacks ${lost.join(', ')}`);
        if (extra.length) say(locale, file, `${key}: has ${extra.join(', ')}, unknown in English`);
      }
    }
    for (const key of own.keys()) if (!en.has(key)) say(locale, file, `${key}: does not exist in English`);
  }
}
for (const locale of locales) {
  let extra = [];
  try {
    extra = readdirSync(new URL(`messages/${locale}/`, root)).filter((f) => !files.includes(f));
  } catch {
    // Every file of this language is already reported missing.
  }
  extra.forEach((f) => say(locale, f, 'file that does not exist in English'));
}

for (const [locale, byFile] of Object.entries(problems)) {
  console.error(`\n${locale}`);
  for (const [file, lines] of Object.entries(byFile)) {
    console.error(`  ${file}`);
    lines.forEach((l) => console.error(`    ${l}`));
  }
}
if (count) {
  console.error(`\n${count} to fix.`);
  process.exit(1);
}
console.log(`${locales.length} languages, ${keys} messages each: complete.`);
