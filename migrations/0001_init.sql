-- Single-admin studio. Each save produces an immutable avatar version.
CREATE TABLE avatar_versions (
  id TEXT PRIMARY KEY NOT NULL,
  profile TEXT NOT NULL CHECK (json_valid(profile)),
  created_at INTEGER NOT NULL
);

-- One immutable snapshot per share, pinned to an avatar version. A tombstone
-- preserves the call ledger after the owner erases the content and link.
CREATE TABLE shares (
  id TEXT PRIMARY KEY NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  avatar_version_id TEXT REFERENCES avatar_versions(id),
  code TEXT UNIQUE,
  snapshot TEXT CHECK (snapshot IS NULL OR json_valid(snapshot)),
  status TEXT NOT NULL CHECK (status IN ('draft','published','revoked','deleted')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  revoked_at INTEGER,
  CHECK (status = 'deleted' OR (snapshot IS NOT NULL AND code IS NOT NULL AND avatar_version_id IS NOT NULL)),
  CHECK (status != 'published' OR expires_at IS NOT NULL)
);
CREATE INDEX shares_by_date ON shares(created_at DESC);

CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY NOT NULL,
  window_id INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX rate_limits_by_time ON rate_limits(last_seen);
