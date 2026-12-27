-- The latest page an agent was asked to write, one per problem.
-- before, after: the problem as the agent found it and as it left it, as JSON. Undoing compares with `after`, puts back `before`.
CREATE TABLE drafts (
  problem_id TEXT PRIMARY KEY REFERENCES problems(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, status TEXT NOT NULL,
  prompt TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', questions TEXT NOT NULL DEFAULT '[]', error TEXT,
  before TEXT, after TEXT, started_by TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;
