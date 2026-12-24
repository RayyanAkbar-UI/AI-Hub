-- Accounts, invites, consent, runs and the simulated credit ledger. See ADR-013.
-- Runs as the owner, on an empty database. The server never uses the owner.

-- Roles belong to the whole PostgreSQL installation, so they may exist already.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'aihub_auth') THEN
    CREATE ROLE aihub_auth LOGIN;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'aihub_app') THEN
    CREATE ROLE aihub_app LOGIN;
  END IF;
END
$$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO aihub_auth, aihub_app;

-- Sign-in ---------------------------------------------------------------------------------
-- Table and column names are the ones Better Auth expects.

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO aihub_auth;

CREATE TABLE auth."user" (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  -- `.test` is reserved, so no address in this table can belong to a person.
  email text NOT NULL UNIQUE CHECK (email = lower(email) AND email LIKE '%_@_%.test'),
  "emailVerified" boolean NOT NULL DEFAULT false,
  image text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth.session (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  "expiresAt" timestamptz NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON auth.session ("userId");

CREATE TABLE auth.account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "userId" uuid NOT NULL REFERENCES auth."user" (id) ON DELETE CASCADE,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  scope text,
  password text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("providerId", "accountId")
);
CREATE INDEX ON auth.account ("userId");

CREATE TABLE auth.verification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identifier text NOT NULL,
  value text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON auth.verification (identifier);

CREATE TABLE auth.rate_limits (
  -- A hash, so that no address of a person or computer is stored.
  key text PRIMARY KEY CHECK (key ~ '^[0-9a-f]{64}$'),
  window_start timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA auth TO aihub_auth;

-- Accounts --------------------------------------------------------------------------------

-- Kept without a name or an address when a person deletes their data, so that the ledger
-- still adds up.
CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  role text NOT NULL CHECK (role IN ('tester', 'admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  -- The `epoch` of contracts 2.x: estimates and runs belong to it.
  epoch uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CHECK ((status = 'deleted') = (deleted_at IS NOT NULL))
);

CREATE TABLE invites (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  role text NOT NULL CHECK (role IN ('tester', 'admin')),
  simulated_credits bigint NOT NULL CHECK (simulated_credits BETWEEN 0 AND 9007199254740991),
  -- NULL for the first administrator, whose invite comes from the setup command.
  created_by uuid REFERENCES accounts (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_by uuid UNIQUE REFERENCES accounts (id),
  used_at timestamptz,
  CHECK (expires_at > created_at),
  CHECK ((used_by IS NULL) = (used_at IS NULL))
);

CREATE TABLE consents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  consent_version text NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 50),
  -- The language on the screen when the person decided. It never changes afterwards.
  displayed_locale text NOT NULL CHECK (displayed_locale IN ('id', 'en')),
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX ON consents (owner_id, id);

-- Credits ---------------------------------------------------------------------------------
-- Amounts are whole simulated credits. They have no value and never become money.
-- The upper limit is the largest whole number that JavaScript represents exactly.

CREATE DOMAIN credit_amount AS bigint CHECK (VALUE BETWEEN 0 AND 9007199254740991);

CREATE TABLE service_state (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  is_paused boolean NOT NULL DEFAULT false,
  changed_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO service_state DEFAULT VALUES;

CREATE TABLE budget_periods (
  id uuid PRIMARY KEY,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  limit_credits credit_amount NOT NULL,
  reserved credit_amount NOT NULL DEFAULT 0,
  settled credit_amount NOT NULL DEFAULT 0,
  CHECK (ends_at > starts_at),
  CONSTRAINT period_within_limit CHECK (reserved + settled <= limit_credits)
);

CREATE TABLE allowances (
  owner_id uuid PRIMARY KEY REFERENCES accounts (id),
  granted credit_amount NOT NULL DEFAULT 0,
  reserved credit_amount NOT NULL DEFAULT 0,
  settled credit_amount NOT NULL DEFAULT 0,
  CONSTRAINT allowance_within_grant CHECK (reserved + settled <= granted)
);

CREATE TABLE estimates (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  epoch uuid NOT NULL,
  -- The request itself holds the prompt, so only its hash is stored.
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  worst_case credit_amount NOT NULL,
  price_version text NOT NULL,
  timeout_seconds integer NOT NULL CHECK (timeout_seconds > 0),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON estimates (owner_id);

CREATE TABLE runs (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  client_request_id uuid NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  estimate_id uuid NOT NULL,
  epoch uuid NOT NULL,
  task_type text NOT NULL,
  timeout_seconds integer NOT NULL CHECK (timeout_seconds > 0),
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'running', 'waiting_approval', 'completed', 'failed', 'cancelled')),
  error_code text,
  -- IDs of the answers and files of the run. The server does not store the texts themselves
  -- anywhere but in run_events.
  result_refs jsonb NOT NULL DEFAULT '[]',
  cancel_requested boolean NOT NULL DEFAULT false,
  -- Set and committed before any work starts. After a crash it says whether work may have begun.
  dispatched_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (owner_id, client_request_id),
  CHECK ((status IN ('completed', 'failed', 'cancelled')) = (finished_at IS NOT NULL))
);

CREATE TABLE run_events (
  run_id uuid NOT NULL REFERENCES runs (id) ON DELETE CASCADE,
  seq integer NOT NULL CHECK (seq > 0),
  owner_id uuid NOT NULL REFERENCES accounts (id),
  event jsonb NOT NULL,
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE reservations (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  period_id uuid NOT NULL REFERENCES budget_periods (id),
  -- No foreign key: the run is deleted with the person's data, the reservation is not.
  run_id uuid NOT NULL UNIQUE,
  amount credit_amount NOT NULL,
  -- `unresolved`: the usage is not known. The credits stay reserved.
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'unresolved', 'settled', 'released')),
  settled_amount credit_amount,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, owner_id),
  CHECK ((status = 'settled') = (settled_amount IS NOT NULL)),
  CONSTRAINT settled_within_reservation CHECK (settled_amount <= amount)
);
CREATE INDEX ON reservations (owner_id);

CREATE TABLE ledger_entries (
  -- The order of the entries.
  position bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES accounts (id),
  type text NOT NULL CHECK (type IN ('grant', 'reserve', 'release', 'settle')),
  -- Real money needs a new migration, which cannot happen by accident.
  unit text NOT NULL DEFAULT 'simulated_credit' CHECK (unit = 'simulated_credit'),
  amount credit_amount NOT NULL,
  reservation_id uuid,
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (reservation_id, owner_id) REFERENCES reservations (id, owner_id),
  CHECK ((type = 'grant') = (reservation_id IS NULL))
);
CREATE INDEX ON ledger_entries (owner_id, position);

CREATE TABLE audit_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES accounts (id),
  action text NOT NULL CHECK (action ~ '^[a-z_.]{1,64}$'),
  resource_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Entries of % are never changed or deleted', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END
$$;
CREATE TRIGGER ledger_entries_fixed BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER audit_events_fixed BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Who may see and change what -------------------------------------------------------------

-- The signed-in person, set by the server for one transaction. NULL shows no row.
CREATE FUNCTION current_account() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.account_id', true), '')::uuid
$$;

ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE allowances ENABLE ROW LEVEL SECURITY;
ALTER TABLE estimates ENABLE ROW LEVEL SECURITY;
ALTER TABLE runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE run_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY own ON accounts USING (id = current_account());
CREATE POLICY own ON consents USING (owner_id = current_account());
CREATE POLICY own ON allowances USING (owner_id = current_account());
CREATE POLICY own ON estimates USING (owner_id = current_account());
CREATE POLICY own ON runs USING (owner_id = current_account());
CREATE POLICY own ON run_events USING (owner_id = current_account());
CREATE POLICY own ON reservations USING (owner_id = current_account());
CREATE POLICY own ON ledger_entries USING (owner_id = current_account());
CREATE POLICY own ON audit_events USING (actor_id = current_account());

CREATE POLICY redeem ON invites TO aihub_auth USING (true);

-- Not owned by anyone. Everybody's reservation has to count against them.
CREATE POLICY everyone ON budget_periods TO aihub_app USING (true);
CREATE POLICY read ON service_state FOR SELECT TO aihub_app USING (true);
-- The server may pause on its own when a charge is wrong. Only an administrator may resume.
CREATE POLICY change ON service_state FOR UPDATE TO aihub_app USING (true) WITH CHECK (
  is_paused
  OR EXISTS (
    SELECT FROM accounts
    WHERE id = current_account() AND role = 'admin' AND status = 'active'
  )
);

GRANT SELECT, INSERT ON accounts, consents, ledger_entries, audit_events TO aihub_auth;
GRANT SELECT, INSERT, UPDATE (granted) ON allowances TO aihub_auth;
GRANT SELECT, INSERT, UPDATE (used_by, used_at) ON invites TO aihub_auth;

GRANT SELECT, UPDATE (status, epoch, deleted_at) ON accounts TO aihub_app;
GRANT SELECT, UPDATE (revoked_at) ON consents TO aihub_app;
GRANT SELECT, INSERT ON ledger_entries, audit_events TO aihub_app;
GRANT SELECT, UPDATE (is_paused, changed_at) ON service_state TO aihub_app;
GRANT SELECT, UPDATE (reserved, settled) ON budget_periods TO aihub_app;
GRANT SELECT, UPDATE (reserved, settled) ON allowances TO aihub_app;
GRANT SELECT, INSERT, DELETE ON estimates, run_events TO aihub_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON runs TO aihub_app;
GRANT SELECT, INSERT, UPDATE (status, settled_amount, updated_at) ON reservations TO aihub_app;

-- The two functions below run with the rights of the owner. Each does one narrow thing.

-- After a crash, the server has to find the runs of everybody. This shows IDs only.
CREATE FUNCTION unfinished_runs() RETURNS TABLE (run_id uuid, owner_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT id, runs.owner_id FROM public.runs WHERE finished_at IS NULL ORDER BY created_at, id
$$;

-- Lets a person delete their own name, address, password and sessions together with their
-- data, in one transaction.
CREATE FUNCTION delete_own_sign_in() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM auth."user" WHERE id = public.current_account()
$$;

REVOKE ALL ON FUNCTION unfinished_runs(), delete_own_sign_in() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION unfinished_runs(), delete_own_sign_in() TO aihub_app;
