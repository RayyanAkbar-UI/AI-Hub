-- Projects, notes, uploaded and created files, and the consent for memory. See ADR-015 and ADR-017.

-- Rises with every change of the memory consent. Whoever changes anything below locks this row.
ALTER TABLE accounts ADD COLUMN memory_revision integer NOT NULL DEFAULT 0
  CHECK (memory_revision >= 0);

-- Set when a note or file that the run was given is deleted. Nothing is stored for it after that
-- but its end.
ALTER TABLE runs ADD COLUMN context_revoked boolean NOT NULL DEFAULT false;
ALTER TABLE runs ADD UNIQUE (id, owner_id);

-- The page chooses the IDs, so each person has IDs of their own. If they were unique for
-- everybody, a refused ID would tell that somebody else uses it.
CREATE TABLE projects (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id)
);

CREATE TABLE notes (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  id uuid NOT NULL,
  project_id uuid NOT NULL,
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, project_id) REFERENCES projects (owner_id, id) ON DELETE CASCADE
);
CREATE INDEX ON notes (owner_id, project_id);

CREATE TABLE files (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  id uuid NOT NULL,
  project_id uuid NOT NULL,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 150),
  kind text NOT NULL CHECK (kind IN ('txt', 'md', 'csv')),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 1048576),
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (owner_id, project_id) REFERENCES projects (owner_id, id) ON DELETE CASCADE,
  CHECK (octet_length(content) = size_bytes)
);
CREATE INDEX ON files (owner_id, project_id);

-- Files that a run created. They outlive the conversation, but not the account.
CREATE TABLE artifacts (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  id uuid NOT NULL,
  run_id uuid NOT NULL,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 150),
  mime text NOT NULL,
  extension text NOT NULL CHECK (extension ~ '^[a-z0-9]{1,10}$'),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 20971520),
  content bytea NOT NULL,
  -- Another mode needs a new migration, like real money in the ledger.
  source_mode text NOT NULL DEFAULT 'mock' CHECK (source_mode = 'mock'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id),
  FOREIGN KEY (run_id, owner_id) REFERENCES runs (id, owner_id) ON DELETE CASCADE,
  CHECK (octet_length(content) = size_bytes)
);
CREATE INDEX ON artifacts (run_id, owner_id);

-- An ID that was deleted is never accepted again. No content, no name and no time.
CREATE TABLE deleted_items (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('project', 'note', 'file', 'artifact')),
  PRIMARY KEY (owner_id, id)
);

-- Not in `consents`, whose rows are kept after the account is deleted. These are not.
CREATE TABLE memory_consents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  consent_version text NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 50),
  displayed_locale text NOT NULL CHECK (displayed_locale IN ('id', 'en')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX ON memory_consents (owner_id, id);
CREATE UNIQUE INDEX one_active_memory_consent ON memory_consents (owner_id)
  WHERE revoked_at IS NULL;

ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE files ENABLE ROW LEVEL SECURITY;
ALTER TABLE artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE deleted_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE memory_consents ENABLE ROW LEVEL SECURITY;

CREATE POLICY own ON projects USING (owner_id = current_account());
CREATE POLICY own ON notes USING (owner_id = current_account());
CREATE POLICY own ON files USING (owner_id = current_account());
CREATE POLICY own ON artifacts USING (owner_id = current_account());
CREATE POLICY own ON deleted_items USING (owner_id = current_account());
CREATE POLICY own ON memory_consents USING (owner_id = current_account());

GRANT UPDATE (memory_revision) ON accounts TO aihub_app;
GRANT SELECT, INSERT, DELETE ON projects, notes, files, artifacts, deleted_items, memory_consents
  TO aihub_app;
GRANT UPDATE (text, updated_at) ON notes TO aihub_app;
GRANT UPDATE (revoked_at) ON memory_consents TO aihub_app;
