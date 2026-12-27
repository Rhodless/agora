import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ADMIN_EMAIL } from '../types.ts';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member', status TEXT NOT NULL DEFAULT 'invited', color TEXT NOT NULL DEFAULT 'blue',
  password_hash TEXT, created_at INTEGER NOT NULL, last_seen_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS invites (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '',
  timeout_s INTEGER NOT NULL DEFAULT 300, instructions TEXT NOT NULL DEFAULT '',
  last_check_at INTEGER, last_check_ok INTEGER, last_check_error TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS problems (
  id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, title TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ouvert', priority TEXT NOT NULL DEFAULT 'moyenne', tags TEXT NOT NULL DEFAULT '[]',
  owner_id TEXT REFERENCES users(id) ON DELETE SET NULL, body TEXT, body_text TEXT NOT NULL DEFAULT '', body_version INTEGER NOT NULL DEFAULT 0,
  decision TEXT NOT NULL DEFAULT '', decided_at INTEGER,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, problem_id)
) STRICT;
CREATE TABLE IF NOT EXISTS reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  read_at INTEGER NOT NULL, PRIMARY KEY (user_id, problem_id)
) STRICT;
CREATE TABLE IF NOT EXISTS solutions (
  id TEXT PRIMARY KEY, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  title TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', pros TEXT NOT NULL DEFAULT '[]', cons TEXT NOT NULL DEFAULT '[]',
  compromise TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'proposee',
  author_kind TEXT NOT NULL, author_id TEXT NOT NULL, debate_id TEXT, position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS solutions_problem ON solutions(problem_id, position);
CREATE TABLE IF NOT EXISTS votes (
  solution_id TEXT NOT NULL REFERENCES solutions(id) ON DELETE CASCADE, voter_kind TEXT NOT NULL, voter_id TEXT NOT NULL,
  value TEXT NOT NULL, comment TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
  PRIMARY KEY (solution_id, voter_kind, voter_id)
) STRICT;
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  thread_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL, author_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text', status TEXT NOT NULL DEFAULT 'done',
  text TEXT NOT NULL DEFAULT '', error TEXT, round INTEGER, debate_id TEXT, reply_to TEXT,
  created_at INTEGER NOT NULL, edited_at INTEGER, deleted_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS messages_problem ON messages(problem_id, thread_id, created_at);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, created_at);
CREATE TABLE IF NOT EXISTS reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (message_id, user_id, emoji)
) STRICT;
CREATE TABLE IF NOT EXISTS debates (
  id TEXT PRIMARY KEY, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE, message_id TEXT NOT NULL,
  question TEXT NOT NULL, agents TEXT NOT NULL, rounds INTEGER NOT NULL, round INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'running', synthesizer TEXT NOT NULL, consensus TEXT, error TEXT,
  started_by TEXT NOT NULL, created_at INTEGER NOT NULL, ended_at INTEGER
) STRICT;
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE, message_id TEXT, thread_id TEXT,
  actor_kind TEXT NOT NULL, actor_id TEXT NOT NULL, preview TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, read_at INTEGER
) STRICT;
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, created_at);
`;

/** Changements du schéma, dans l'ordre. `PRAGMA user_version` retient combien sont passés : n'ajouter qu'à la fin. */
const MIGRATIONS = [
  // done_at : fin d'une réponse d'agent, écrite dans un message plus ancien. Les index évitent de lire les textes pour la liste des problèmes.
  `ALTER TABLE messages ADD COLUMN done_at INTEGER;
   CREATE INDEX messages_live ON messages(problem_id, created_at, done_at, author_id) WHERE deleted_at IS NULL;
   CREATE INDEX messages_busy ON messages(problem_id) WHERE status IN ('pending', 'streaming') AND deleted_at IS NULL;`,
  `CREATE TABLE IF NOT EXISTS tokens (
     id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER
   ) STRICT;`,
];

function migrate(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const { user_version: done } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (const sql of MIGRATIONS.slice(done)) db.exec(sql);
    db.exec(`PRAGMA user_version = ${Math.max(done, MIGRATIONS.length)}; COMMIT`);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const DEFAULT_CONTEXT = `Décrivez ici votre équipe et ce qu’elle construit.
Dites aussi ce qui ne se négocie pas.
L'équipe est petite et livre vite. Une bonne réponse est tranchée, chiffrée quand c'est possible, et applicable dès cette semaine.`;

/** Identifiant court, sûr dans une URL et dans une mention `<@id>`. */
export const newId = () => randomBytes(9).toString('base64url');

// turbopackIgnore : sans lui, le build croit que l'app lit tout le projet et l'embarque.
export const dbFile = () => resolve(/* turbopackIgnore: true */ process.env.AGORA_DB ?? 'data/agora.db');

function open(): DatabaseSync {
  const file = dbFile();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  db.exec(SCHEMA);
  migrate(db);

  const now = Date.now();
  db.prepare(
    `INSERT INTO users (id, email, name, role, status, color, created_at) VALUES (?, ?, 'Admin', 'admin', 'invited', 'gray', ?)
     ON CONFLICT(email) DO NOTHING`,
  ).run(newId(), ADMIN_EMAIL, now);
  const agent = db.prepare('INSERT INTO agents (id, model) VALUES (?, ?) ON CONFLICT(id) DO NOTHING');
  agent.run('claude', '');
  agent.run('codex', '');
  // Le modèle par défaut du CLI muse n'est pas ouvert à tous les comptes : on fixe celui qui répond.
  agent.run('muse', 'muse-spark-1.2');
  agent.run('gemini', '');
  const setting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING');
  setting.run('debateRounds', '3');
  setting.run('synthesizer', 'claude');
  setting.run('context', DEFAULT_CONTEXT);

  // Un redémarrage coupe les réponses en cours : on le dit au lieu de laisser un message tourner sans fin.
  db.prepare(
    `UPDATE messages SET status = 'error', error = 'Le serveur a redémarré pendant la réponse.', done_at = ? WHERE status IN ('pending', 'streaming')`,
  ).run(now);
  // Avant de clore les débats : ils disent quels problèmes n'ont été laissés « En débat » que par la coupure.
  // Même règle que `settle` (engine/debate.ts) : un débat voisin abouti pendant celui qui est coupé laisse une question à trancher.
  db.exec(
    `UPDATE problems SET status = iif(EXISTS (
       SELECT 1 FROM debates cut JOIN debates ok ON ok.problem_id = cut.problem_id AND ok.status = 'done' AND ok.ended_at >= cut.created_at
       WHERE cut.problem_id = problems.id AND cut.status IN ('running', 'synthesizing')), 'a_trancher', 'ouvert')
     WHERE status = 'debat' AND id IN (SELECT problem_id FROM debates WHERE status IN ('running', 'synthesizing'))`,
  );
  db.prepare(
    `UPDATE debates SET status = 'error', error = 'Le serveur a redémarré pendant le débat.', ended_at = ? WHERE status IN ('running', 'synthesizing')`,
  ).run(now);
  return db;
}

// Une seule connexion par processus, y compris quand Next recharge les modules ou les duplique par route.
const g = globalThis as unknown as { __agoraDb?: DatabaseSync };
export function db(): DatabaseSync {
  return (g.__agoraDb ??= open());
}

type Param = string | number | null;
export const all = <T>(sql: string, ...p: Param[]) => db().prepare(sql).all(...p) as T[];
export const get = <T>(sql: string, ...p: Param[]) => db().prepare(sql).get(...p) as T | undefined;
export const run = (sql: string, ...p: Param[]) => db().prepare(sql).run(...p);

/** Transaction synchrone : ne jamais y mettre d'await. */
export function tx<T>(fn: () => T): T {
  db().exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db().exec('COMMIT');
    return out;
  } catch (e) {
    db().exec('ROLLBACK');
    throw e;
  }
}
