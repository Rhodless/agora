-- The picture of a person. `users.avatar` is its version: lists read that, and never the bytes.
ALTER TABLE users ADD COLUMN avatar TEXT;
CREATE TABLE avatars (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, type TEXT NOT NULL, bytes BLOB NOT NULL
) STRICT;
