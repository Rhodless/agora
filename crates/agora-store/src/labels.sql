-- What people call the stages of a problem, and its priorities. problems.status and problems.priority hold these ids.
-- name: NULL for a built-in one never renamed, which every reader sees in their language.
CREATE TABLE statuses (
  id TEXT PRIMARY KEY, name TEXT, kind TEXT NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL, position INTEGER NOT NULL
) STRICT;
INSERT INTO statuses (id, kind, color, icon, position) VALUES
  ('open', 'open', 'gray', 'dot', 0), ('debating', 'debating', 'blue', 'dot', 1), ('to_decide', 'to_decide', 'yellow', 'dot', 2),
  ('decided', 'decided', 'green', 'dot', 3), ('dropped', 'dropped', 'brown', 'dot', 4);
CREATE TABLE priorities (
  id TEXT PRIMARY KEY, name TEXT, color TEXT NOT NULL, icon TEXT NOT NULL, position INTEGER NOT NULL, is_default INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO priorities (id, color, icon, position, is_default) VALUES
  ('urgent', 'red', '', 0, 0), ('high', 'orange', '', 1, 0), ('medium', 'yellow', '', 2, 1), ('low', 'gray', '', 3, 0);
CREATE UNIQUE INDEX priorities_default ON priorities(is_default) WHERE is_default = 1;
