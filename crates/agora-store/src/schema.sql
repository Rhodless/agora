CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;

CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL, status TEXT NOT NULL, color TEXT NOT NULL, locale TEXT, password_hash TEXT,
  owner INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, last_seen_at INTEGER
) STRICT;
CREATE UNIQUE INDEX users_owner ON users(owner) WHERE owner = 1;

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE codes (
  email TEXT PRIMARY KEY COLLATE NOCASE, code_hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, expires_at INTEGER NOT NULL
) STRICT;
CREATE TABLE tokens (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER
) STRICT;

-- key: sealed with the instance key. status: last ProviderStatus, as JSON.
CREATE TABLE providers (
  id TEXT PRIMARY KEY, vendor TEXT NOT NULL, access TEXT NOT NULL, label TEXT NOT NULL, base_url TEXT, key TEXT, key_hint TEXT,
  status TEXT, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, provider_id TEXT NOT NULL, vendor TEXT NOT NULL, model TEXT, effort TEXT,
  instructions TEXT NOT NULL DEFAULT '', timeout_s INTEGER NOT NULL DEFAULT 300, enabled INTEGER NOT NULL DEFAULT 1,
  position INTEGER NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER
) STRICT;

CREATE TABLE problems (
  id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, title TEXT NOT NULL, icon TEXT NOT NULL, status TEXT NOT NULL, priority TEXT NOT NULL,
  tags TEXT NOT NULL, owner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  body TEXT, body_text TEXT NOT NULL DEFAULT '', body_version INTEGER NOT NULL DEFAULT 0, decision TEXT NOT NULL DEFAULT '', decided_at INTEGER,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER
) STRICT;
CREATE TABLE favorites (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, problem_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE reads (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  read_at INTEGER NOT NULL, PRIMARY KEY (user_id, problem_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE solutions (
  id TEXT PRIMARY KEY, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  title TEXT NOT NULL, summary TEXT NOT NULL, pros TEXT NOT NULL, cons TEXT NOT NULL, compromise TEXT NOT NULL, status TEXT NOT NULL,
  author_kind TEXT NOT NULL, author_id TEXT NOT NULL, debate_id TEXT, position INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
) STRICT;
CREATE INDEX solutions_problem ON solutions(problem_id, position);
CREATE TABLE votes (
  solution_id TEXT NOT NULL REFERENCES solutions(id) ON DELETE CASCADE, voter_kind TEXT NOT NULL, voter_id TEXT NOT NULL,
  value TEXT NOT NULL, comment TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (solution_id, voter_kind, voter_id)
) STRICT, WITHOUT ROWID;

-- error: Note as JSON. done_at: when an agent finished writing, later than created_at; unread markers need it.
CREATE TABLE messages (
  id TEXT PRIMARY KEY, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE, thread_id TEXT REFERENCES messages(id) ON DELETE CASCADE,
  author_kind TEXT NOT NULL, author_id TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, text TEXT NOT NULL, error TEXT, round INTEGER,
  debate_id TEXT, reply_to TEXT, created_at INTEGER NOT NULL, done_at INTEGER, edited_at INTEGER, deleted_at INTEGER
) STRICT;
CREATE INDEX messages_problem ON messages(problem_id, thread_id, created_at);
CREATE INDEX messages_thread ON messages(thread_id, created_at);
-- Holds every column the list of problems reads, deleted_at included, so that it never opens the messages.
CREATE INDEX messages_live ON messages(problem_id, created_at, done_at, author_id, deleted_at) WHERE deleted_at IS NULL;
CREATE INDEX messages_busy ON messages(problem_id) WHERE status IN ('pending', 'streaming') AND deleted_at IS NULL;
CREATE TABLE reactions (
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (message_id, user_id, emoji)
) STRICT, WITHOUT ROWID;
CREATE TABLE debates (
  id TEXT PRIMARY KEY, problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE, message_id TEXT NOT NULL, question TEXT NOT NULL,
  agent_ids TEXT NOT NULL, skipped TEXT NOT NULL, rounds INTEGER NOT NULL, round INTEGER NOT NULL, status TEXT NOT NULL, synthesizer TEXT,
  consensus TEXT, error TEXT, started_by TEXT NOT NULL, created_at INTEGER NOT NULL, ended_at INTEGER
) STRICT;
CREATE INDEX debates_problem ON debates(problem_id);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  problem_id TEXT NOT NULL REFERENCES problems(id) ON DELETE CASCADE, message_id TEXT, thread_id TEXT,
  actor_kind TEXT NOT NULL, actor_id TEXT NOT NULL, preview TEXT NOT NULL, created_at INTEGER NOT NULL, read_at INTEGER
) STRICT;
CREATE INDEX notifications_user ON notifications(user_id, created_at);
