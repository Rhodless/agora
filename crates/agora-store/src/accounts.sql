-- Whoever signs in, on a server that other machines reach. password: Argon2. key: SHA-256, as every digest here, of a
-- secret that only its holder has. removed_at: can no longer come in, and keeps a name on what they did.
CREATE TABLE people (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, admin INTEGER NOT NULL,
  key TEXT UNIQUE, locale TEXT, about TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, seen_at INTEGER, removed_at INTEGER
) STRICT;
CREATE TABLE sessions (
  digest TEXT PRIMARY KEY, person_id TEXT NOT NULL REFERENCES people(id), expires_at INTEGER NOT NULL
) STRICT;

-- person_id: whose password it changes. NULL: it creates an account. admin: made from a terminal on the server, not by an
-- admin of the app. An account that it creates is that of an admin.
CREATE TABLE links (
  digest TEXT PRIMARY KEY, person_id TEXT REFERENCES people(id), admin INTEGER NOT NULL, expires_at INTEGER NOT NULL
) STRICT;

-- NULL where nobody signs in, and for what was there before.
ALTER TABLE questions ADD COLUMN asked_by TEXT REFERENCES people(id);
ALTER TABLE questions ADD COLUMN decided_by TEXT REFERENCES people(id);
ALTER TABLE questions ADD COLUMN deleted_by TEXT REFERENCES people(id);
ALTER TABLE debates ADD COLUMN asked_by TEXT REFERENCES people(id);
ALTER TABLE debates ADD COLUMN stopped_by TEXT REFERENCES people(id);
