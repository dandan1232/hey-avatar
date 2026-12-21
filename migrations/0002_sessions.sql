-- The Durable Object serializes one organization. Keep the reservation and its
-- settlement on a single row, including across Worker deployments / evictions.
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  share_id TEXT NOT NULL REFERENCES shares(id),
  visitor_ref TEXT NOT NULL,
  request_id TEXT NOT NULL,
  demo INTEGER NOT NULL CHECK (demo IN (0, 1)),
  client_label TEXT NOT NULL UNIQUE,
  anam_session_id TEXT UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('reserved', 'issued', 'active', 'stopping', 'failed', 'settled')),
  reserved_seconds INTEGER NOT NULL CHECK (reserved_seconds > 0),
  created_at INTEGER NOT NULL,
  token_expires_at INTEGER NOT NULL,
  started_at INTEGER,
  deadline_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  missing_since INTEGER,
  ended_at INTEGER,
  session_length_ms INTEGER CHECK (session_length_ms >= 0),
  used_seconds INTEGER NOT NULL DEFAULT 0 CHECK (used_seconds >= 0),
  settled_at INTEGER,
  end_reason TEXT,
  UNIQUE (share_id, visitor_ref, request_id),
  CHECK ((settled_at IS NULL) = (status NOT IN ('failed', 'settled')))
);

-- Free tier allows one active session across all links, including unbound tokens.
CREATE UNIQUE INDEX sessions_single_pending ON sessions ((1)) WHERE settled_at IS NULL;
CREATE INDEX sessions_share_usage ON sessions (share_id, status);
CREATE INDEX sessions_period_usage ON sessions (status, started_at);
