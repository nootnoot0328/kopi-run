-- Reconstructed from the live D1 schema (applied 2026-11-02). The original file was never pushed.
CREATE TABLE registered_teams (
  token_hash TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX registered_teams_creation ON registered_teams(created_by, created_at);
