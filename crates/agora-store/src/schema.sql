-- A single row, for the single person who uses this file.
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1), locale TEXT NOT NULL DEFAULT 'en', rounds INTEGER NOT NULL DEFAULT 3, about TEXT NOT NULL DEFAULT ''
) STRICT;
INSERT INTO settings (id) VALUES (1);

-- key: sealed with the instance key. status: last ProviderStatus, as JSON.
CREATE TABLE providers (
  id TEXT PRIMARY KEY, vendor TEXT NOT NULL, access TEXT NOT NULL, label TEXT NOT NULL, base_url TEXT, key TEXT, key_hint TEXT,
  status TEXT, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, provider_id TEXT NOT NULL, vendor TEXT NOT NULL, model TEXT, effort TEXT,
  enabled INTEGER NOT NULL DEFAULT 1, position INTEGER NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER
) STRICT;

-- AUTOINCREMENT: the address of an erased question never leads to another one. decision_from: Choice as JSON.
CREATE TABLE questions (
  number INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, title TEXT NOT NULL, context TEXT NOT NULL,
  decision TEXT, decision_from TEXT, decided_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
) STRICT;

-- ended_at: NULL while it runs. agent_ids, skipped, result and error are JSON.
CREATE TABLE debates (
  id TEXT PRIMARY KEY, question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE, text TEXT NOT NULL,
  agent_ids TEXT NOT NULL, skipped TEXT NOT NULL, rounds INTEGER NOT NULL, round INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'running', result TEXT, error TEXT, created_at INTEGER NOT NULL, ended_at INTEGER
) STRICT;
CREATE INDEX debates_question ON debates(question_id);
CREATE UNIQUE INDEX debates_open ON debates(question_id) WHERE ended_at IS NULL;

-- against, dropped and error are JSON.
CREATE TABLE turns (
  id TEXT PRIMARY KEY, debate_id TEXT NOT NULL REFERENCES debates(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, round INTEGER NOT NULL,
  kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', claim TEXT, against TEXT, dropped TEXT NOT NULL DEFAULT '[]',
  text TEXT NOT NULL DEFAULT '', error TEXT, created_at INTEGER NOT NULL, ended_at INTEGER
) STRICT;
CREATE INDEX turns_debate ON turns(debate_id);
