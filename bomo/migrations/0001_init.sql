-- Bomo: shared workspace for Oscar, Ben and Alf.
-- All timestamps are ISO-8601 UTC strings; ids are random text ids.

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'member', 'agent')),
  color         TEXT NOT NULL DEFAULT '#0f766e',
  password_hash TEXT,               -- pbkdf2$iterations$salt_b64$hash_b64 ; NULL until invite accepted
  ics_token     TEXT NOT NULL UNIQUE, -- secret for the user's calendar feed
  ics_import_url TEXT,              -- user's own calendar "secret iCal address" (optional)
  ics_last_sync TEXT,
  ics_last_error TEXT,
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL
);

CREATE TABLE invites (
  token_hash  TEXT PRIMARY KEY,     -- sha256 of the token in the link
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  user_agent  TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE api_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  token_hash  TEXT NOT NULL UNIQUE,
  prefix      TEXT NOT NULL,        -- first characters, shown in the UI
  created_at  TEXT NOT NULL,
  last_used_at TEXT
);

CREATE TABLE login_attempts (
  key         TEXT NOT NULL,        -- 'u:<username>' or 'ip:<address>'
  at          TEXT NOT NULL
);
CREATE INDEX login_attempts_key ON login_attempts(key, at);

CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color       TEXT NOT NULL DEFAULT '#0f766e',
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('idea', 'active', 'paused', 'done')),
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE tasks (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  notes       TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'done')),
  assignee_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  due_at      TEXT,
  position    REAL NOT NULL DEFAULT 0,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX tasks_project ON tasks(project_id, status);
CREATE INDEX tasks_due ON tasks(due_at);

CREATE TABLE events (
  id          TEXT PRIMARY KEY,
  project_id  TEXT REFERENCES projects(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  notes       TEXT NOT NULL DEFAULT '',
  location    TEXT NOT NULL DEFAULT '',
  starts_at   TEXT NOT NULL,
  ends_at     TEXT NOT NULL,
  all_day     INTEGER NOT NULL DEFAULT 0,
  source      TEXT NOT NULL DEFAULT 'bomo' CHECK (source IN ('bomo', 'import')),
  owner_id    TEXT REFERENCES users(id) ON DELETE CASCADE, -- for imported events: whose calendar
  external_uid TEXT,
  created_by  TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX events_range ON events(starts_at, ends_at);
CREATE UNIQUE INDEX events_import_uid ON events(owner_id, external_uid) WHERE source = 'import';

CREATE TABLE event_attendees (
  event_id    TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE activity (
  id          TEXT PRIMARY KEY,
  project_id  TEXT REFERENCES projects(id) ON DELETE CASCADE,
  user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind        TEXT NOT NULL,        -- 'note' (written by a person/agent) or a system kind
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX activity_project ON activity(project_id, created_at);
CREATE INDEX activity_recent ON activity(created_at);
