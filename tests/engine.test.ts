import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CLIS, reader } from '../src/lib/server/engine/adapters.ts';
import { convene, parseConsensus } from '../src/lib/server/engine/rules.ts';
import { explain } from '../src/lib/server/engine/run.ts';
import { sandboxEnv, sandboxProfile } from '../src/lib/server/engine/sandbox.ts';
import { AGENT_IDS, type AgentId } from '../src/lib/types.ts';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}.jsonl`, import.meta.url));

function read(id: AgentId, bytes: Buffer, size: number) {
  let text = '';
  let done = 0;
  const errors: string[] = [];
  const r = reader(id, (p) => {
    text += p.text ?? '';
    if (p.done) done++;
    if (p.error) errors.push(p.error);
  });
  for (let i = 0; i < bytes.length; i += size) r.push(bytes.subarray(i, i + size));
  r.end();
  return { text, done, errors };
}

const FULL: [AgentId, string, (last: any) => string][] = [
  ['claude', 'claude', (l) => l.result],
  ['claude', 'claude-recherche', (l) => l.result],
  ['muse', 'muse', (l) => l.payload.text],
  ['gemini', 'gemini', (l) => l.result.response],
  ['codex', 'codex', () => 'La dernière version stable de Bun est **1.5.0**, d’après le [dépôt officiel sur GitHub](https://github.com/oven-sh/bun/releases/tag/bun-v1.5.0).'],
];

for (const [id, name, expected] of FULL)
  test(`${name} : le texte est complet, même coupé au milieu d'une ligne ou d'un accent`, () => {
    const bytes = fixture(name);
    const last = JSON.parse(bytes.toString().trim().split('\n').at(-1)!);
    for (const size of [1, 7, 100, bytes.length]) assert.deepEqual(read(id, bytes, size), { text: expected(last), done: 1, errors: [] });
  });

test('une dernière ligne sans retour à la ligne est lue', () => {
  const bytes = Buffer.from(fixture('gemini').toString().trimEnd());
  assert.equal(read('gemini', bytes, 64).done, 1);
});

test('un modèle refusé donne une phrase claire, sans détail technique', () => {
  for (const [id, name] of [['claude', 'Claude'], ['codex', 'Codex'], ['muse', 'Muse'], ['gemini', 'Gemini']] as const) {
    const { errors, done } = read(id, fixture(`${id}-erreur`), 50);
    assert.equal(errors.length, 1, id);
    assert.equal(done, 0);
    assert.equal(explain({ id, name, model: 'x-1' }, errors[0]), `${name} refuse le modèle « x-1 ». Choisissez-en un autre dans les réglages des agents.`);
  }
});

test('les autres pannes connues sont traduites', () => {
  const say = (raw: string) => explain({ id: 'codex', name: 'Codex', model: '' }, raw);
  assert.match(say('Error: Not signed in. To authenticate, run: codex login'), /Lancez « codex login »/);
  assert.match(say('Not logged in · Please run /login'), /n’est pas connecté/);
  assert.match(say("You've hit your usage limit. Try again at 3pm."), /limite de son abonnement/);
  assert.match(say('error sending request for url (https://…)'), /connexion de la machine/);
  assert.equal(say('panicked at /Users/x/y.rs:12\nstack backtrace'), 'Codex s’est arrêté sans répondre. Réessayez.');
});

test('un seul agent répond, plusieurs débattent', () => {
  const all = [...AGENT_IDS];
  assert.deepEqual(convene('Bonjour <@u1>', all), { called: [], off: [] });
  assert.deepEqual(convene('<@codex> un avis ?', all), { called: ['codex'], off: [] });
  assert.deepEqual(convene('<@muse> et <@claude>', all), { called: ['claude', 'muse'], off: [] });
  assert.deepEqual(convene('<@agents> débattez', ['claude', 'gemini']), { called: ['claude', 'gemini'], off: [] });
  assert.deepEqual(convene('<@agents>', ['claude']), { called: ['claude'], off: [] });
  assert.deepEqual(convene('<@codex> <@claude>', ['claude']), { called: ['claude'], off: ['codex'] });
});

const good = {
  outcome: 'compromis',
  headline: 'On garde SQLite.',
  text: 'Accord sur { SQLite }.',
  disagreements: ['Codex : veut Postgres'],
  solutions: [{ title: 'Garder SQLite', summary: 'Un fichier.', pros: ['simple'], cons: [], compromise: '', votes: [{ agent: 'Claude', value: 'valide', comment: 'oui' }, { agent: 'codex', value: 'reserve' }, { agent: 'gemini', value: 'refuse' }] }],
};

test('le consensus est lu même entouré de texte, de barrières ou de sauts de ligne bruts', () => {
  const json = JSON.stringify(good, null, 2);
  for (const raw of [json, `Voici {le consensus} :\n\`\`\`json\n${json}\n\`\`\`\nBonne lecture.`, json.replace('On garde SQLite.', 'On garde\nSQLite.'), JSON.stringify({ consensus: good })]) {
    const c = parseConsensus(raw, ['claude', 'codex']);
    assert.equal(c.outcome, 'compromis');
    // Un vote par participant, dans l'ordre ; celui d'un agent absent du débat est ignoré.
    assert.deepEqual(c.solutions[0].votes.map((v) => [v.agent, v.value]), [['claude', 'valide'], ['codex', 'reserve']]);
    assert.equal(c.solutions[0].adoptedId, null);
  }
  const refused = { ...good.solutions[0], title: 'Tout réécrire', votes: ['claude', 'codex'].map((agent) => ({ agent, value: 'refuse' })) };
  const kept = parseConsensus(JSON.stringify({ ...good, solutions: [...good.solutions, refused] }), ['claude', 'codex']).solutions;
  assert.deepEqual(kept.map((s) => s.title), ['Garder SQLite'], 'une solution refusée par tous n’est pas proposée');
});

test('titres et commentaires de vote perdent leur markdown, le consensus le garde', () => {
  const [s] = good.solutions;
  const marked = { ...good, headline: 'Garder `VACUUM INTO`, **sans** réplication', text: 'Garder `WAL`.', solutions: [{ ...s, title: '**Garder** `SQLite`', votes: [{ agent: 'claude', value: 'valide', comment: 'Oui, `WAL` *suffit*' }] }] };
  const c = parseConsensus(JSON.stringify(marked), ['claude']);
  assert.deepEqual([c.headline, c.solutions[0].title, c.solutions[0].votes[0].comment], ['Garder VACUUM INTO, sans réplication', 'Garder SQLite', 'Oui, WAL suffit']);
  assert.equal(c.text, 'Garder `WAL`.');
});

test('un consensus incomplet est refusé avec une erreur exploitable', () => {
  assert.throws(() => parseConsensus('Je ne sais pas.', ['claude']), /Aucun objet JSON/);
  assert.throws(() => parseConsensus(JSON.stringify(good), ['claude', 'muse']), /vote de "muse"/);
  assert.throws(() => parseConsensus(JSON.stringify({ ...good, outcome: 'bof' }), ['claude']), /outcome/);
  assert.throws(() => parseConsensus(JSON.stringify({ ...good, solutions: [] }), ['claude']), /solutions/);
});

test('le bac à sable ferme les fichiers, les programmes et le réseau local', { skip: process.platform !== 'darwin' }, (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agora-test-')));
  t.after(() => rmSync(dir, { recursive: true }));
  const project = process.cwd();
  const others: Record<AgentId, string> = { claude: '.codex/auth.json', codex: '.claude.json', muse: '.codex/auth.json', gemini: '.claude.json' };
  for (const id of AGENT_IDS) {
    // Le profil interdit de lancer un shell : on l'ouvre ici, pour lui seul, afin d'essayer les accès.
    const profile = `${sandboxProfile(id, dir)}\n(allow process-exec* (literal "/bin/bash"))`;
    const script = `
      r() { if { IFS= read -r x < "$1"; } 2>/dev/null; then echo "LU $1"; fi; }
      r '${project}/CLAUDE.md'; r '${project}/data/agora.db'; r '${homedir()}/.zshrc'; r '${homedir()}/.gitconfig'; r '${homedir()}/${others[id]}'
      r '${homedir()}/.gemini/antigravity-cli/history.jsonl'; r '${homedir()}/.gemini/antigravity-cli/settings.json'
      r '${homedir()}/.codex/history.jsonl'; r '${homedir()}/.local/share/muse/tui-history.jsonl'; r /opt/homebrew/var/mongodb/WiredTiger
      kill -0 ${process.pid} 2>/dev/null && echo SIGNAL
      for d in Desktop Documents Downloads .ssh .aws .kube .gnupg 'Library/Application Support/Google/Chrome'; do for f in "${homedir()}/$d"/*; do [ -e "$f" ] && echo "LISTE $f"; done; done
      { echo x > '${homedir()}/agora-interdit'; } 2>/dev/null && echo ECRIT
      { echo x > '${dir}/permis' && read -r y < '${dir}/permis'; } 2>/dev/null && echo "travail $y"
      /bin/ls / >/dev/null 2>&1 && echo LANCE
      { : > /dev/tcp/127.0.0.1/9; } 2>&1 | { read -r m; case "$m" in *'not permitted'*) echo ferme;; *) echo "reseau $m";; esac; }`;
    const out = spawnSync('/usr/bin/sandbox-exec', ['-p', profile, '/bin/bash', '-c', script], { env: sandboxEnv(id, dir), encoding: 'utf8' });
    assert.equal(out.stdout, 'travail x\nferme\n', `${id} : ${out.stdout}${out.stderr}`);
  }
});

test('Gemini garde la recherche web et rien d’autre, dans un dossier personnel jetable', (t) => {
  const { args } = CLIS.gemini.command({ system: '', prompt: '', model: '', effort: '', promptFile: '' });
  const { deny } = JSON.parse(args[args.indexOf('--settings') + 1]).permissions;
  for (const tool of ['read_file(*)', 'write_file(*)', 'command(*)', 'mcp(*)']) assert.ok(deny.includes(tool), tool);
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agora-test-')));
  t.after(() => rmSync(dir, { recursive: true }));
  assert.equal(sandboxEnv('gemini', dir).HOME, join(dir, 'maison'));
});

test("l'environnement donné aux CLIs ne contient rien du serveur", () => {
  process.env.SECRET_DU_SERVEUR = 'x';
  const env = sandboxEnv('claude', '/tmp/x');
  assert.ok(!('SECRET_DU_SERVEUR' in env));
  assert.ok(!Object.keys(env).some((k) => /KEY|TOKEN|SECRET/.test(k)));
});
