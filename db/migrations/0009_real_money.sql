-- Real money under an approval with an amount and a last day. See ADR-027.
--
-- Every amount below is a whole number of micro-rupiah. None of these tables refers to a table of
-- simulated credits, and none of those has changed.

CREATE DOMAIN micro_idr AS bigint CHECK (VALUE BETWEEN 0 AND 9007199254740991);

-- Tasks hold no amount, so both kinds share the table. The database knows no other mode.
ALTER TABLE runs ADD COLUMN mode text NOT NULL DEFAULT 'mock' CHECK (mode IN ('mock', 'live'));
ALTER TABLE runs ADD CONSTRAINT a_real_model_only_answers
  CHECK (mode = 'mock' OR (task_type = 'ask' AND NOT is_temporary));

-- Nothing changes the mode of a task, so the server may not either.
REVOKE UPDATE ON runs FROM aihub_app;
GRANT UPDATE (status, error_code, result_refs, cancel_requested, dispatched_at, updated_at,
  finished_at, context_revoked, payload_hash, content_deleted_at, pause_expired) ON runs TO aihub_app;

-- Approval --------------------------------------------------------------------------------

-- Only the owner of the database can add one, which is the command on the computer of the server.
CREATE TABLE real_approvals (
  -- The newest one counts.
  position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  provider text NOT NULL CHECK (provider IN ('openai', 'anthropic')),
  model_id text NOT NULL CHECK (char_length(model_id) BETWEEN 1 AND 200),
  limit_micro_idr micro_idr NOT NULL CHECK (limit_micro_idr > 0),
  max_calls integer NOT NULL CHECK (max_calls BETWEEN 1 AND 100),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT at_most_31_days
    CHECK (ends_at > starts_at AND extract(epoch FROM ends_at - starts_at) <= 31 * 86400)
);

-- An entry of its own, so that the approval never changes. There is none for the last day, which is
-- part of the check of every call.
CREATE TABLE real_approval_ends (
  approval_id uuid PRIMARY KEY REFERENCES real_approvals (id),
  reason text NOT NULL CHECK (reason IN ('administrator', 'replaced', 'bill_above_reservation')),
  ended_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Tax, fee and exchange rate, each with the page where it was read. The newest entry of a provider
-- counts. Whether it is complete and current is checked for every call, and not here.
CREATE TABLE real_price_inputs (
  position bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id uuid NOT NULL UNIQUE,
  provider text NOT NULL CHECK (provider IN ('openai', 'anthropic')),
  inputs jsonb NOT NULL CHECK (jsonb_typeof(inputs) = 'object'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Ledger ------------------------------------------------------------------------------------

-- The counters of an approval. Every change of its money holds the lock on this row. There is no upper
-- limit here, because a bill above its reservation is real and has to be booked.
CREATE TABLE real_totals (
  approval_id uuid PRIMARY KEY REFERENCES real_approvals (id),
  position bigint NOT NULL UNIQUE,
  calls integer NOT NULL DEFAULT 0 CHECK (calls >= 0),
  reserved micro_idr NOT NULL DEFAULT 0,
  settled micro_idr NOT NULL DEFAULT 0
);

CREATE TABLE real_estimates (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  epoch uuid NOT NULL,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  worst_case micro_idr NOT NULL,
  price_version text NOT NULL,
  timeout_seconds integer NOT NULL CHECK (timeout_seconds > 0),
  expires_at timestamptz NOT NULL
);
CREATE INDEX ON real_estimates (owner_id);

CREATE TABLE real_reservations (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  approval_id uuid NOT NULL REFERENCES real_approvals (id),
  -- No foreign key: the run is deleted with the data of the person, the money is not.
  run_id uuid NOT NULL UNIQUE,
  amount micro_idr NOT NULL CHECK (amount > 0),
  price_version text NOT NULL,
  -- `unresolved`: nobody knows what the call cost. The money stays held until somebody does.
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'unresolved', 'settled', 'released')),
  -- The mark. Stored before anything is sent. Without it, nothing was sent.
  sent_at timestamptz,
  settled_amount micro_idr,
  -- What the provider said about a call that failed. It is shown and never booked by itself.
  reported_amount micro_idr,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (id, owner_id, approval_id),
  CHECK ((status = 'settled') = (settled_amount IS NOT NULL)),
  CONSTRAINT only_the_mark_decides CHECK (CASE status WHEN 'active' THEN true
    WHEN 'released' THEN sent_at IS NULL ELSE sent_at IS NOT NULL END)
);
CREATE INDEX ON real_reservations (approval_id);
CREATE INDEX ON real_reservations (owner_id);
-- One call at a time, for everybody together.
CREATE UNIQUE INDEX one_real_call ON real_reservations ((true)) WHERE status = 'active';

-- reserve + excess = settle + release, once a call is closed. `send` counts a call and has no amount.
CREATE TABLE real_entries (
  position bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  approval_id uuid NOT NULL REFERENCES real_approvals (id),
  reservation_id uuid NOT NULL,
  type text NOT NULL CHECK (type IN ('reserve', 'send', 'settle', 'release', 'excess')),
  unit text NOT NULL DEFAULT 'micro_idr' CHECK (unit = 'micro_idr'),
  amount micro_idr NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- The same thing cannot be booked twice.
  UNIQUE (reservation_id, type),
  FOREIGN KEY (reservation_id, owner_id, approval_id)
    REFERENCES real_reservations (id, owner_id, approval_id),
  CHECK (type <> 'send' OR amount = 0)
);
CREATE INDEX ON real_entries (approval_id);

CREATE TRIGGER real_approvals_fixed BEFORE UPDATE OR DELETE OR TRUNCATE ON real_approvals
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER real_approval_ends_fixed BEFORE UPDATE OR DELETE OR TRUNCATE ON real_approval_ends
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER real_price_inputs_fixed BEFORE UPDATE OR DELETE OR TRUNCATE ON real_price_inputs
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
CREATE TRIGGER real_entries_fixed BEFORE UPDATE OR DELETE OR TRUNCATE ON real_entries
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();

-- Who may see and change what -------------------------------------------------------------

ALTER TABLE real_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_approval_ends ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_price_inputs ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_totals ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_estimates ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE real_entries ENABLE ROW LEVEL SECURITY;

CREATE POLICY own ON real_approvals USING (owner_id = current_account());
CREATE POLICY own ON real_estimates USING (owner_id = current_account());
CREATE POLICY own ON real_reservations USING (owner_id = current_account());
CREATE POLICY own ON real_entries USING (owner_id = current_account());
-- These name no person.
CREATE POLICY everyone ON real_totals TO aihub_app USING (true);
CREATE POLICY everyone ON real_price_inputs TO aihub_app USING (true);
CREATE POLICY read ON real_approval_ends FOR SELECT TO aihub_app USING (true);
-- The server ends an approval on its own only after a wrong bill. Nobody can take an end back.
CREATE POLICY finish ON real_approval_ends FOR INSERT TO aihub_app WITH CHECK (
  reason = 'bill_above_reservation' OR (reason = 'administrator' AND is_administrator())
);

-- No role of the server can add an approval or a price, or raise one.
GRANT SELECT ON real_approvals, real_price_inputs TO aihub_app;
GRANT SELECT, INSERT ON real_approval_ends, real_entries TO aihub_app;
GRANT SELECT, UPDATE (calls, reserved, settled) ON real_totals TO aihub_app;
GRANT SELECT, INSERT, DELETE ON real_estimates TO aihub_app;
GRANT SELECT, INSERT, UPDATE (status, sent_at, settled_amount, reported_amount, updated_at)
  ON real_reservations TO aihub_app;

-- How many counters and calls do not fit their entries. One statement, so all of one moment.
CREATE FUNCTION real_differences() RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH entries AS (
    SELECT *, CASE WHEN type IN ('reserve', 'excess') THEN amount
      WHEN type IN ('settle', 'release') THEN -amount ELSE 0 END AS change
    FROM public.real_entries
  ), by_approval AS (
    SELECT approval_id, sum(change) AS reserved, count(*) FILTER (WHERE type = 'send') AS calls,
      coalesce(sum(amount) FILTER (WHERE type = 'settle'), 0) AS settled
    FROM entries GROUP BY approval_id
  ), by_call AS (
    SELECT reservation_id AS id, sum(change) AS open,
      count(*) FILTER (WHERE type = 'send') AS sends,
      sum(amount) FILTER (WHERE type = 'reserve') AS amount,
      sum(amount) FILTER (WHERE type = 'settle') AS settled
    FROM entries GROUP BY reservation_id
  )
  SELECT (
    (SELECT count(*) FROM public.real_approvals a
       LEFT JOIN public.real_totals t ON t.approval_id = a.id
       LEFT JOIN by_approval e ON e.approval_id = a.id
     WHERE (t.position, t.calls, t.reserved, t.settled) IS DISTINCT FROM
       (a.position, coalesce(e.calls, 0), coalesce(e.reserved, 0), coalesce(e.settled, 0)))
    + (SELECT count(*) FROM public.real_reservations r LEFT JOIN by_call e USING (id)
     WHERE e.amount IS DISTINCT FROM r.amount
       OR e.sends <> (r.sent_at IS NOT NULL)::integer
       OR e.settled IS DISTINCT FROM r.settled_amount
       OR e.open <> CASE WHEN r.status IN ('active', 'unresolved') THEN r.amount ELSE 0 END)
  )::integer
$$;

-- Everything about the newest approval, in one statement. One row, also without an approval. Only for
-- the owner of the database.
CREATE FUNCTION real_state()
  RETURNS TABLE (id uuid, owner_id uuid, provider text, model_id text, limit_micro_idr bigint,
    max_calls integer, starts_at timestamptz, ends_at timestamptz, end_reason text, calls integer,
    reserved bigint, settled bigint, held_count bigint, held bigint, differences integer,
    is_paused boolean, checked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.id, a.owner_id, a.provider, a.model_id, a.limit_micro_idr, a.max_calls, a.starts_at,
    a.ends_at, e.reason, coalesce(t.calls, 0), coalesce(t.reserved, 0), coalesce(t.settled, 0),
    h.count, h.amount, public.real_differences(), s.pause_reason IS NOT NULL, clock_timestamp()
  FROM public.service_state s
    LEFT JOIN (SELECT * FROM public.real_approvals ORDER BY position DESC LIMIT 1) AS a ON true
    LEFT JOIN public.real_approval_ends e ON e.approval_id = a.id
    LEFT JOIN public.real_totals t ON t.approval_id = a.id
    CROSS JOIN LATERAL (
      SELECT count(*) AS count, coalesce(sum(r.amount), 0)::bigint AS amount
      FROM public.real_reservations r WHERE r.approval_id = a.id AND r.status = 'unresolved'
    ) AS h
$$;

-- The same for the account that the approval names and for an administrator. Anybody else learns only
-- that it names somebody else.
CREATE FUNCTION real_facts()
  RETURNS TABLE (is_named boolean, id uuid, provider text, model_id text, limit_micro_idr bigint,
    max_calls integer, starts_at timestamptz, ends_at timestamptz, end_reason text, calls integer,
    reserved bigint, settled bigint, held_count bigint, held bigint, differences integer,
    is_paused boolean, checked_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH state AS (
    SELECT s.owner_id IS NULL OR s.owner_id IS NOT DISTINCT FROM public.current_account() AS is_named,
      s.* FROM public.real_state() s
  )
  SELECT s.is_named, v.id, v.provider, v.model_id, v.limit_micro_idr, v.max_calls, v.starts_at,
    v.ends_at, v.end_reason, v.calls, v.reserved, v.settled, v.held_count, v.held, v.differences,
    v.is_paused, v.checked_at
  FROM state s LEFT JOIN state v ON v.is_named OR public.is_administrator()
$$;

-- Without the person and the run, also of earlier approvals.
CREATE FUNCTION real_held()
  RETURNS TABLE (id uuid, approval_id uuid, amount bigint, reported bigint, held_since timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT id, approval_id, amount, reported_amount, updated_at FROM public.real_reservations
  WHERE status = 'unresolved' AND public.is_administrator() ORDER BY updated_at, id
$$;

-- Only for the server, which books in the name of the person. It never tells the administrator.
CREATE FUNCTION real_reservation_owner(wanted uuid) RETURNS uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT owner_id FROM public.real_reservations WHERE id = wanted AND public.is_administrator()
$$;

-- As in 0004, and the same for real estimates.
CREATE OR REPLACE FUNCTION forget_expired_estimates() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.estimates SET payload_hash = public.hash_of_id(id)
  WHERE expires_at < now() AND payload_hash <> public.hash_of_id(id);
  UPDATE public.real_estimates SET payload_hash = public.hash_of_id(id)
  WHERE expires_at < now() AND payload_hash <> public.hash_of_id(id)
$$;

REVOKE ALL ON FUNCTION real_differences(), real_state(), real_facts(), real_held(),
  real_reservation_owner(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION real_differences(), real_facts(), real_held(),
  real_reservation_owner(uuid) TO aihub_app;
