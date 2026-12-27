// Prints the licences of the code a release contains: the Rust crates and the packages of the web app. CI ships the
// result.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('..', import.meta.url));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const found = new Map(); // Text of a licence, to the packages that carry it.

function add(name, dir, licence, authors) {
  const files = readdirSync(dir, { withFileTypes: true }).filter(
    (f) => f.isFile() && /^(licen[cs]e|copying|notice|copyright|unlicense)/i.test(f.name),
  );
  const texts = files.map((f) => readFileSync(join(dir, f.name), 'utf8').trim());
  if (!texts.length)
    texts.push(`No licence file in the package. It declares ${licence ?? 'none'}${authors ? `, by ${authors}` : ''}.`);
  for (const text of texts) found.set(text, (found.get(text) ?? new Set()).add(name));
}

const metadata = execFileSync('cargo', ['metadata', '--format-version', '1', '--locked'], {
  cwd: web,
  encoding: 'utf8',
  maxBuffer: 1 << 28,
});
for (const crate of JSON.parse(metadata).packages) {
  // Our own crates have no source.
  if (crate.source)
    add(`${crate.name} ${crate.version}`, dirname(crate.manifest_path), crate.license, crate.authors.join(', '));
}

const seen = new Set();
function follow(from) {
  for (const name of Object.keys(json(join(from, 'package.json')).dependencies ?? {})) {
    let folder = from;
    while (!existsSync(join(folder, 'node_modules', name, 'package.json'))) {
      if (folder === dirname(folder)) throw new Error(`${name} is not installed: run bun install`);
      folder = dirname(folder);
    }
    const dir = join(folder, 'node_modules', name);
    if (seen.has(dir)) continue;
    seen.add(dir);
    const { version, license, author } = json(join(dir, 'package.json'));
    add(`${name} ${version}`, dir, license, author?.name ?? author);
    follow(dir);
  }
}
follow(web);

console.log('Agora is under the MIT licence. It contains or is built with the software below, under these licences.');
for (const [text, names] of found)
  console.log(`\n${'='.repeat(80)}\n${[...names].join('\n')}\n${'-'.repeat(80)}\n\n${text}`);
