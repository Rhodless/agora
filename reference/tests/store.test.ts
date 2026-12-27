import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { Consensus, Message, ProblemDetail, ProblemSummary, SearchResults, Solution, StreamEvent } from '../src/lib/types.ts';

// Les vraies routes sur une base jetable. Seuls sont remplacés les cookies de Next et le moteur, pour ne lancer aucun agent.
const dir = mkdtempSync(join(tmpdir(), 'agora-test-'));
process.env.AGORA_DB = join(dir, 'test.db');
const fake = globalThis as unknown as { testCookie: string; dispatched: string[]; stopped: string[] };
Object.assign(fake, { testCookie: '', dispatched: [], stopped: [] });

const src = pathToFileURL(join(import.meta.dirname, '../src/')).href;
const stub = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true });
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'next/headers') return stub('export const cookies = async () => ({ get: () => ({ value: globalThis.testCookie }) })');
    if (spec === '@/lib/server/engine')
      return stub('export const dispatch = (m) => { globalThis.dispatched.push(m.id) }; export const stopMessage = (id) => { globalThis.stopped.push(id) }');
    if (spec.startsWith('@/')) return next(`${src}${spec.slice(2)}.ts`, ctx);
    if (spec.startsWith('.') && !spec.endsWith('.ts') && ctx.parentURL?.startsWith(src)) return next(`${spec}.ts`, ctx);
    return next(spec, ctx);
  },
});

const { all, get, run } = await import('../src/lib/server/db.ts');
const { hashToken } = await import('../src/lib/server/auth.ts');
const { subscribe } = await import('../src/lib/server/bus.ts');
const store = await import('../src/lib/server/store.ts');

const events: StreamEvent[] = [];
subscribe((e) => events.push(e));
after(() => rmSync(dir, { recursive: true, force: true }));

for (const [id, role, status] of [['ana', 'member', 'active'], ['bob', 'member', 'active'], ['chef', 'admin', 'active'], ['parti', 'member', 'disabled']]) {
  run('INSERT INTO users (id, email, name, role, status, created_at) VALUES (?, ?, ?, ?, ?, 0)', id, `${id}@example.com`, id, role, status);
  run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)', hashToken(id), id, Date.now() + 60_000);
}

/** Appelle une route comme le ferait le client : `call('ana', 'PATCH', 'problems/[id]', id, corps)`. */
async function call<T>(who: string, method: string, path: string, id = '', body?: unknown, query = '') {
  fake.testCookie = who;
  const mod = await import(`${src}app/api/${path.replaceAll('[', '%5B').replaceAll(']', '%5D')}/route.ts`);
  const req = new Request(`http://agora.test/${query}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const res: Response = await mod[method](req, { params: Promise.resolve({ id }) });
  return { status: res.status, data: (await res.json()) as T & { error?: string } };
}
const create = async (body: unknown = {}) => (await call<ProblemDetail>('ana', 'POST', 'problems', '', body)).data;
const say = async (who: string, problemId: string, text: string, threadId?: string) =>
  (await call<Message>(who, 'POST', 'problems/[id]/messages', problemId, { text, threadId })).data;
const pause = () => new Promise((r) => setTimeout(r, 3));

test('numérotation continue, jamais réattribuée après un archivage', async () => {
  const a = await create();
  const b = await create({ title: 'Deux' });
  assert.equal(a.title, '');
  assert.equal(b.number, a.number + 1);
  assert.equal((await call('bob', 'DELETE', 'problems/[id]', b.id)).status, 403);
  assert.equal((await call('ana', 'DELETE', 'problems/[id]', b.id)).status, 200);
  assert.equal((await call('ana', 'GET', 'problems/[id]', b.id)).status, 404);
  assert.equal((await create()).number, b.number + 1);
  assert.equal((await call('bob', 'POST', 'problems/[id]/restore', b.id)).status, 403);
  assert.equal((await call('ana', 'POST', 'problems/[id]/restore', b.id)).status, 200);
  assert.equal((await call<ProblemDetail>('ana', 'GET', 'problems/[id]', b.id)).data.title, 'Deux');
  assert.equal((await call('inconnu', 'GET', 'problems')).status, 401);
});

test('propriétés : étiquettes, décision, responsable', async () => {
  const p = await create();
  const patch = (body: unknown) => call<ProblemDetail>('ana', 'PATCH', 'problems/[id]', p.id, body);
  assert.deepEqual((await patch({ tags: [' prix ', 'prix', '', 'droit'] })).data.tags, ['prix', 'droit']);
  assert.equal((await patch({ title: 'x'.repeat(301) })).status, 400);
  assert.equal((await patch({ status: 'nul' })).data.error, 'Statut inconnu.');
  assert.ok((await patch({ status: 'decide' })).data.decidedAt);
  assert.equal((await patch({ status: 'ouvert' })).data.decidedAt, null);
  assert.equal((await patch({ ownerId: 'parti' })).status, 400);
  await patch({ ownerId: 'bob' });
  await patch({ ownerId: 'bob', title: 'Même responsable' });
  assert.equal(get<{ n: number }>(`SELECT count(*) AS n FROM notifications WHERE user_id = 'bob' AND kind = 'assigned' AND problem_id = ?`, p.id)?.n, 1);
});

test('corps de page : le second enregistrement sur la même version est refusé', async () => {
  const p = await create();
  const save = (bodyVersion: number, bodyText: string) =>
    call<{ bodyVersion: number }>('ana', 'PUT', 'problems/[id]/body', p.id, { body: { type: 'doc', content: [] }, bodyText, bodyVersion });
  assert.equal((await save(0, 'un')).data.bodyVersion, 1);
  assert.equal((await save(0, 'deux')).status, 409);
  assert.equal(store.problemText(p.id), 'un');
  assert.equal((await save(1, 'x'.repeat(2_000_001))).status, 400);
  assert.equal((await save(1, 'x'.repeat(4_000_001))).status, 413);
  assert.deepEqual((await call<ProblemDetail>('ana', 'GET', 'problems/[id]', p.id)).data.body, { type: 'doc', content: [] });
});

test('décision et solution : un texte changé par un collègue n’est pas écrasé sans avoir été vu', async () => {
  const p = await create();
  const decide = async (who: string, decision: string, seen: string) => (await call(who, 'PATCH', 'problems/[id]', p.id, { decision, seen: { decision: seen } })).status;
  assert.equal(await decide('ana', 'Oui', ''), 200);
  assert.equal(await decide('bob', 'Non', ''), 409);
  assert.equal(store.getProblem(p.id)?.decision, 'Oui');
  // Le même envoi rejoué passe, comme l'enregistrement après relecture.
  assert.equal(await decide('ana', 'Oui', ''), 200);
  assert.equal(await decide('bob', 'Non', 'Oui'), 200);

  const s = (await call<Solution>('ana', 'POST', 'problems/[id]/solutions', p.id, { title: 'A', pros: ['un'] })).data;
  const patch = async (body: unknown) => (await call('bob', 'PATCH', 'solutions/[id]', s.id, body)).status;
  assert.equal(await patch({ pros: ['deux'], seen: s }), 200);
  assert.equal(await patch({ pros: ['trois'], seen: s }), 409);
  assert.equal(await patch({ title: 'B', seen: s }), 200, 'un autre champ ne gêne pas');
  assert.equal(await patch({ status: 'retenue' }), 200);
});

test('recherche : un message se trouve par le texte lu, pas par son markdown', async () => {
  const p = await create({ title: 'Recherche' });
  await say('ana', p.id, 'Voir a\\_b et **mi**-temps avec <@bob>');
  const found = async (q: string) => (await call<SearchResults>('ana', 'GET', 'search', '', undefined, `?q=${encodeURIComponent(q)}`)).data.messages.map((m) => m.excerpt);
  for (const q of ['a_b', 'mi-temps', '@bob']) assert.deepEqual(await found(q), ['Voir a_b et mi-temps avec @bob'], q);
  assert.deepEqual(await found('a\\_b'), []);
});

test('résumé : non lu, occupé, favori', async () => {
  const p = await create();
  const seen = async (who: string) => (await call<ProblemSummary[]>(who, 'GET', 'problems')).data.find((x) => x.id === p.id)!;
  await say('ana', p.id, 'Bonjour');
  assert.equal((await seen('ana')).unread, false);
  assert.equal((await seen('bob')).unread, true);
  await call('bob', 'PUT', 'problems/[id]/read', p.id, {});
  assert.equal((await seen('bob')).unread, false);
  await call('bob', 'PUT', 'problems/[id]/favorite', p.id, { on: true });
  assert.deepEqual([(await seen('bob')).favorite, (await seen('ana')).favorite], [true, false]);
  const answer = store.insertMessage({ problemId: p.id, authorKind: 'agent', authorId: 'claude', status: 'pending' });
  assert.equal((await seen('ana')).busy, true);
  // La réponse finit après la lecture, dans un message créé avant elle : elle redevient non lue.
  await pause();
  await call('ana', 'PUT', 'problems/[id]/read', p.id);
  assert.equal((await seen('ana')).unread, false);
  await pause();
  store.patchMessage(answer.id, { status: 'done', text: 'Voilà' });
  assert.deepEqual([(await seen('ana')).busy, (await seen('ana')).unread], [false, true]);
});

test('pagination : des messages écrits d’un seul coup ne se perdent pas entre deux pages', async () => {
  const p = await create();
  for (let i = 0; i < 9; i++) store.insertMessage({ problemId: p.id, authorKind: 'user', authorId: 'ana', text: `${i}` });
  const seen: string[] = [];
  for (let before: number | undefined; ; ) {
    const page = store.listMessages(p.id, before, 4);
    if (!page.length) break;
    seen.unshift(...page.map((m) => m.text));
    before = page[0].createdAt;
  }
  assert.equal(seen.join(''), '012345678');
});

test('fil : compteur, règles de rattachement, suppression douce', async () => {
  const p = await create();
  const other = await create();
  const root = await say('ana', p.id, 'Racine');
  assert.ok(fake.dispatched.includes(root.id));
  await pause();
  const reply = await say('bob', p.id, 'Réponse', root.id);
  assert.equal(store.getMessage(root.id)?.thread?.count, 1);
  assert.equal((await say('bob', p.id, 'Fil dans un fil', reply.id) as { error?: string }).error, 'Ce fil n’existe pas ou a été supprimé.');
  assert.equal((await call('bob', 'POST', 'problems/[id]/messages', other.id, { text: 'Ailleurs', threadId: root.id })).status, 404);
  assert.equal((await call('bob', 'POST', 'problems/[id]/messages', p.id, { text: '  ' })).status, 400);
  assert.equal((await call('bob', 'GET', 'messages/[id]/thread', reply.id)).status, 404);
  assert.equal((await call('bob', 'PATCH', 'messages/[id]', root.id, { text: 'Non' })).status, 403);
  assert.equal((await call('bob', 'DELETE', 'messages/[id]', root.id)).status, 403);

  // La racine garde sa place tant que son fil vit, puis part avec la dernière réponse.
  await call('ana', 'DELETE', 'messages/[id]', root.id);
  const kept = store.listMessages(p.id);
  assert.deepEqual([kept.length, kept[0].deleted, kept[0].text], [1, true, '']);
  events.length = 0;
  await call('bob', 'DELETE', 'messages/[id]', reply.id);
  assert.deepEqual(events.flatMap((e) => (e.type === 'message.removed' ? [e.id] : [])), [reply.id, root.id]);
  assert.equal(store.listMessages(p.id).length, 0);
});

test('réponse d’agent en cours : arrêtée puis supprimée, par n’importe qui', async () => {
  const p = await create();
  const m = store.insertMessage({ problemId: p.id, authorKind: 'agent', authorId: 'claude', status: 'streaming' });
  assert.equal((await call('bob', 'DELETE', 'messages/[id]', m.id)).status, 200);
  assert.ok(fake.stopped.includes(m.id));
  assert.equal(store.getProblem(p.id)?.busy, false);
});

test('notifications : lues avec la conversation, sauf celles d’un fil, aperçu sans marques', async () => {
  const p = await create();
  const unread = () =>
    all<{ preview: string }>(`SELECT preview FROM notifications WHERE user_id = 'bob' AND problem_id = ? AND read_at IS NULL ORDER BY rowid`, p.id).map((n) => n.preview);
  const root = await say('ana', p.id, '<@bob> avant **vendredi** \\[note]');
  await say('ana', p.id, 'Et <@bob> ici', root.id);
  assert.deepEqual(unread(), ['@bob avant vendredi [note]', 'Et @bob ici']);
  await pause();
  events.length = 0;
  await call('bob', 'PUT', 'problems/[id]/read', p.id);
  await call('bob', 'PUT', 'problems/[id]/read', p.id);
  assert.deepEqual(unread(), ['Et @bob ici']);
  assert.deepEqual(events, [{ type: 'notification', userId: 'bob' }]);
});

test('réouverture : une base d’avant done_at est mise à niveau, un débat coupé rouvre son problème', () => {
  const file = join(dir, 'ancienne.db');
  const script = `
    const { db, all, run } = await import(${JSON.stringify(`${src}lib/server/db.ts`)});
    if (process.argv[1] === 'avant') {
      run("INSERT INTO problems (id, number, status, created_by, created_at, updated_at) VALUES ('p1', 1, 'debat', 'x', 0, 0), ('p2', 2, 'debat', 'x', 0, 0), ('p3', 3, 'debat', 'x', 0, 0), ('p4', 4, 'debat', 'x', 0, 0)");
      run("INSERT INTO messages (id, problem_id, author_kind, author_id, status, created_at) VALUES ('m1', 'p1', 'agent', 'claude', 'streaming', 1)");
      run("INSERT INTO debates (id, problem_id, message_id, question, agents, rounds, synthesizer, started_by, created_at) VALUES ('d1', 'p1', 'm1', '?', '[]', 1, 'claude', 'x', 0)");
      // p3 : un débat voisin a abouti pendant celui qui est coupé. p4 : il avait abouti avant.
      for (const [id, p, status, start, end] of [['d2', 'p3', 'running', 5, null], ['d3', 'p3', 'done', 1, 9], ['d4', 'p4', 'running', 5, null], ['d5', 'p4', 'done', 1, 2]])
        run("INSERT INTO debates (id, problem_id, message_id, question, agents, rounds, synthesizer, started_by, status, created_at, ended_at) VALUES (?, ?, 'm', '?', '[]', 1, 'claude', 'x', ?, ?, ?)", id, p, status, start, end);
      db().exec('DROP INDEX messages_live; DROP INDEX messages_busy; ALTER TABLE messages DROP COLUMN done_at; PRAGMA user_version = 0');
    } else console.log(JSON.stringify([all('SELECT status FROM problems ORDER BY id'), all('SELECT status, done_at > 0 AS fini FROM messages'), all('PRAGMA user_version')]));`;
  const node = (step: string) => execFileSync(process.execPath, ['--input-type=module', '-e', script, step], { env: { ...process.env, AGORA_DB: file }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  node('avant');
  const after = [[{ status: 'ouvert' }, { status: 'debat' }, { status: 'a_trancher' }, { status: 'ouvert' }], [{ status: 'error', fini: 1 }], [{ user_version: 2 }]];
  assert.deepEqual(JSON.parse(node('apres')), after);
  assert.deepEqual(JSON.parse(node('encore')), after);
});

test('réactions : bascule, un seul emoji', async () => {
  const p = await create();
  const m = await say('ana', p.id, 'Vote');
  const react = (emoji: string) => call<Message>('bob', 'PUT', 'messages/[id]/reaction', m.id, { emoji });
  for (const e of ['👍', '❤️', '👍🏽', '👩‍💻', '🇫🇷']) {
    assert.deepEqual((await react(e)).data.reactions, [{ emoji: e, userIds: ['bob'] }], e);
    assert.deepEqual((await react(e)).data.reactions, [], e);
  }
  for (const e of ['', 'a', '1', '👍👍', '👍 ok']) assert.equal((await react(e)).status, 400, e);
});

test('solutions : retenir décide, retirer la dernière retenue rouvre, votes, ordre', async () => {
  const p = await create();
  const add = async (title: string) => (await call<Solution>('ana', 'POST', 'problems/[id]/solutions', p.id, { title })).data;
  const [a, b, c] = [await add('A'), await add('B'), await add('C')];
  const patch = (id: string, body: unknown) => call<Solution>('bob', 'PATCH', 'solutions/[id]', id, body);
  const page = () => store.getProblem(p.id)!;
  assert.equal((await call('ana', 'POST', 'problems/[id]/solutions', p.id, { title: ' ' })).status, 400);
  await patch(c.id, { position: 0 });
  assert.deepEqual(page().solutions.map((s) => s.title), ['C', 'A', 'B']);
  await patch(a.id, { status: 'retenue' });
  await patch(b.id, { status: 'retenue' });
  assert.equal(page().status, 'decide');
  assert.ok(page().decidedAt);
  await patch(a.id, { status: 'ecartee' });
  assert.equal(page().status, 'decide');
  assert.equal((await call('bob', 'DELETE', 'solutions/[id]', b.id)).status, 403);
  await call('ana', 'DELETE', 'solutions/[id]', b.id);
  assert.deepEqual([page().status, page().decidedAt], ['a_trancher', null]);

  const vote = (body: unknown) => call('bob', 'PUT', 'solutions/[id]/vote', a.id, body);
  const votes = () => page().solutions.find((s) => s.id === a.id)!.votes.map((v) => [v.value, v.comment]);
  await vote({ value: 'refuse', comment: 'Trop cher' });
  await vote({ value: 'refuse' });
  assert.deepEqual(votes(), [['refuse', 'Trop cher']]);
  await vote({ value: 'valide' });
  assert.deepEqual(votes(), [['valide', '']]);
  await vote({ value: null });
  assert.deepEqual(votes(), []);
});

test('adopter une solution de débat : une seule fois, puis à nouveau possible si elle est supprimée', async () => {
  const p = await create();
  const consensus: Consensus = {
    outcome: 'compromis', headline: 'Oui', text: 'Oui', disagreements: [],
    solutions: [{ title: 'Pilote', summary: 'Un mois', pros: ['Rapide'], cons: [], compromise: 'Un seul client', votes: [{ agent: 'codex', value: 'reserve', comment: 'À mesurer' }], adoptedId: null }],
  };
  const card = store.insertMessage({ problemId: p.id, authorKind: 'agent', authorId: 'agents', kind: 'debate', debateId: 'd1' });
  run(
    `INSERT INTO debates (id, problem_id, message_id, question, agents, rounds, status, synthesizer, consensus, started_by, created_at)
     VALUES ('d1', ?, ?, 'Alors ?', '["claude","codex"]', 2, 'running', 'claude', ?, 'ana', 0)`,
    p.id, card.id, JSON.stringify(consensus),
  );
  const adopt = (index = 0) => call<Solution>('bob', 'POST', 'debates/[id]/adopt', 'd1', { index });
  assert.equal((await adopt()).status, 409);
  run(`UPDATE debates SET status = 'done' WHERE id = 'd1'`);
  assert.equal((await adopt(4)).status, 404);
  const first = (await adopt()).data;
  assert.deepEqual([first.authorKind, first.authorId, first.status, first.votes[0].voterId], ['agent', 'claude', 'compromis', 'codex']);
  assert.equal((await adopt()).data.id, first.id);
  assert.equal(store.getProblem(p.id)?.solutions.length, 1);
  assert.equal(store.getDebate('d1')?.consensus?.solutions[0].adoptedId, first.id);
  await call('bob', 'DELETE', 'solutions/[id]', first.id);
  assert.equal(store.getDebate('d1')?.consensus?.solutions[0].adoptedId, null);
  assert.notEqual((await adopt()).data.id, first.id);
});

test('agents : changer de modèle ou de réflexion efface la dernière vérification, le reste non', async () => {
  const claude = () => store.listAgents().find((a) => a.id === 'claude')!;
  const checked = () => run("UPDATE agents SET last_check_at = 1, last_check_ok = 1 WHERE id = 'claude'");
  const patch = (who: string, body: object) => call<{ error?: string }>(who, 'PATCH', 'agents/[id]', 'claude', body);
  checked();
  assert.equal((await patch('ana', { model: 'haiku' })).status, 403);
  await patch('chef', { timeoutS: 120, model: '' });
  assert.equal(claude().lastCheckAt, 1, 'rien n’a changé pour le modèle');
  await patch('chef', { model: 'haiku', effort: 'low' });
  assert.deepEqual([claude().model, claude().effort, claude().timeoutS, claude().lastCheckAt, claude().lastCheckOk], ['haiku', 'low', 120, null, null]);
  checked();
  await patch('chef', { effort: '' });
  assert.equal(claude().lastCheckAt, null);
  assert.equal((await patch('chef', { effort: 'ultra' })).status, 400);
  assert.equal((await patch('chef', { model: '--dangerous' })).status, 400);
  assert.deepEqual([claude().model, claude().effort], ['haiku', '']);
  // Un nom Gemini complet, enregistré avant le catalogue, se lit en famille et effort.
  run("UPDATE agents SET model = 'gemini-helium-low' WHERE id = 'gemini'");
  const gemini = store.listAgents().find((a) => a.id === 'gemini')!;
  assert.deepEqual([gemini.model, gemini.effort], ['gemini-helium', 'low']);
});
