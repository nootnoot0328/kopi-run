-- Today's run, shared across a team's phones. Additive only: existing tables are untouched.
-- team_key is 'legacy' for the original team, otherwise the registered team's token_hash.
CREATE TABLE run_picks (
  team_key TEXT NOT NULL,
  person_key TEXT NOT NULL,
  day TEXT NOT NULL,
  who TEXT NOT NULL,
  drink TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (team_key, person_key)
);
CREATE TABLE run_status (
  team_key TEXT PRIMARY KEY,
  device TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  until INTEGER NOT NULL
);
