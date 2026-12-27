-- Warnings, the reason of a pause, reconciliation, the end of an access and reserved request IDs.
-- See ADR-026.

-- Access ----------------------------------------------------------------------------------

-- NULL only for an administrator whose access was not revoked. A revocation moves it to that moment.
ALTER TABLE accounts ADD COLUMN access_ends_at timestamptz;
ALTER TABLE accounts ADD COLUMN access_revoked_at timestamptz;
-- Whoever takes part already gets the same time as somebody who redeems an invite now.
UPDATE accounts SET access_ends_at = coalesce(deleted_at, now() + interval '720 hours')
  WHERE role = 'tester';
ALTER TABLE accounts ADD CONSTRAINT only_administrators_have_no_end
  CHECK ((access_ends_at IS NULL) = (role = 'admin' AND access_revoked_at IS NULL));

ALTER TABLE invites ADD COLUMN revoked_at timestamptz;
-- A used invite is not revoked. The access of its account is.
ALTER TABLE invites ADD CONSTRAINT only_unused_invites_are_revoked
  CHECK (used_by IS NULL OR revoked_at IS NULL);

-- With the rights of the owner, so that the answer does not depend on who may read accounts.
CREATE FUNCTION is_administrator() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (
    SELECT FROM public.accounts WHERE id = public.current_account()
      AND role = 'admin' AND status = 'active' AND access_ends_at IS NULL
  )
$$;

-- Pause -----------------------------------------------------------------------------------

ALTER TABLE service_state ADD COLUMN pause_reason text
  CHECK (pause_reason IN ('administrator', 'charge_above_reservation', 'ledger_mismatch'));
-- The first event after the last end of a pause is the reason.
UPDATE service_state SET pause_reason = coalesce((
  SELECT CASE action WHEN 'charge.above_reservation' THEN 'charge_above_reservation'
    ELSE 'administrator' END
  FROM audit_events WHERE action IN ('service.paused', 'charge.above_reservation')
    AND id > coalesce((SELECT max(id) FROM audit_events WHERE action = 'service.resumed'), 0)
  ORDER BY id LIMIT 1
), 'administrator') WHERE is_paused;
DROP POLICY change ON service_state;
ALTER TABLE service_state DROP COLUMN is_paused;
-- The server may pause on its own. Only an administrator may end a pause.
CREATE POLICY change ON service_state FOR UPDATE TO aihub_app USING (true)
  WITH CHECK (pause_reason IS NOT NULL OR is_administrator());
GRANT UPDATE (pause_reason) ON service_state TO aihub_app;

-- Warnings and reconciliation ---------------------------------------------------------------

CREATE TABLE budget_alerts (
  period_id uuid NOT NULL REFERENCES budget_periods (id),
  percent integer NOT NULL CHECK (percent BETWEEN 1 AND 100),
  reached_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (period_id, percent)
);

-- How many counters of each kind did not fit. A check is never changed.
CREATE TABLE reconciliations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  periods integer NOT NULL CHECK (periods >= 0),
  allowances integer NOT NULL CHECK (allowances >= 0),
  reservations integer NOT NULL CHECK (reservations >= 0)
);

ALTER TABLE budget_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE reconciliations ENABLE ROW LEVEL SECURITY;
CREATE POLICY everyone ON budget_alerts TO aihub_app USING (true);
CREATE POLICY everyone ON reconciliations TO aihub_app USING (true);
GRANT SELECT, INSERT ON budget_alerts, reconciliations TO aihub_app;

-- Compares every counter with the entries. One statement, so all numbers are of one moment.
CREATE FUNCTION ledger_differences()
  RETURNS TABLE (periods integer, allowances integer, reservations integer)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH entries AS (
    SELECT e.owner_id, e.reservation_id, r.period_id, e.type, e.amount,
      CASE e.type WHEN 'reserve' THEN e.amount WHEN 'grant' THEN 0 ELSE -e.amount END AS change
    FROM public.ledger_entries e LEFT JOIN public.reservations r ON r.id = e.reservation_id
  ), by_period AS (
    SELECT period_id, sum(change) AS reserved,
      coalesce(sum(amount) FILTER (WHERE type = 'settle'), 0) AS settled
    FROM entries WHERE period_id IS NOT NULL GROUP BY period_id
  ), by_person AS (
    SELECT owner_id, sum(change) AS reserved,
      coalesce(sum(amount) FILTER (WHERE type = 'settle'), 0) AS settled,
      coalesce(sum(amount) FILTER (WHERE type = 'grant'), 0) AS granted
    FROM entries GROUP BY owner_id
  ), by_reservation AS (
    SELECT reservation_id AS id, count(*) FILTER (WHERE type = 'reserve') AS reserves,
      count(*) FILTER (WHERE type = 'settle') AS settles, sum(change) AS open,
      sum(amount) FILTER (WHERE type = 'reserve') AS amount,
      sum(amount) FILTER (WHERE type = 'settle') AS settled
    FROM entries WHERE reservation_id IS NOT NULL GROUP BY reservation_id
  )
  SELECT
    (SELECT count(*)::integer FROM public.budget_periods p LEFT JOIN by_period e ON e.period_id = p.id
     WHERE p.reserved <> coalesce(e.reserved, 0) OR p.settled <> coalesce(e.settled, 0)
       OR p.reserved::numeric + p.settled > p.limit_credits),
    (SELECT count(*)::integer FROM public.allowances a FULL JOIN by_person e USING (owner_id)
     WHERE (a.granted, a.reserved, a.settled) IS DISTINCT FROM
         (coalesce(e.granted, 0), coalesce(e.reserved, 0), coalesce(e.settled, 0))
       OR a.reserved::numeric + a.settled > a.granted),
    (SELECT count(*)::integer FROM public.reservations r LEFT JOIN by_reservation e USING (id)
     WHERE e.reserves IS DISTINCT FROM 1 OR e.amount <> r.amount
       OR e.settles <> (r.status = 'settled')::integer
       OR e.settled IS DISTINCT FROM r.settled_amount
       OR e.open <> CASE WHEN r.status IN ('active', 'unresolved') THEN r.amount ELSE 0 END)
$$;

-- What an administrator sees and ends -------------------------------------------------------
-- These run with the rights of the owner, because an administrator may not read the rows of others.
-- Each checks the role itself.

CREATE FUNCTION held_reservations()
  RETURNS TABLE (id uuid, period_id uuid, credits bigint, held_since timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT id, period_id, amount, updated_at FROM public.reservations
  WHERE status = 'unresolved' AND public.is_administrator() ORDER BY updated_at, id
$$;

-- Only for the server, which books in the name of the person. It never tells the administrator.
CREATE FUNCTION reservation_owner(wanted uuid) RETURNS TABLE (owner_id uuid, run_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT owner_id, run_id FROM public.reservations
  WHERE id = wanted AND public.is_administrator()
$$;

CREATE FUNCTION list_invites()
  RETURNS TABLE (id uuid, credits bigint, created_at timestamptz, expires_at timestamptz,
    state text, access_ends_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT i.id, i.simulated_credits, i.created_at, i.expires_at,
    CASE
      WHEN i.used_by IS NOT NULL THEN
        CASE WHEN a.status = 'active' AND coalesce(a.access_ends_at > now(), true)
          THEN 'used' ELSE 'ended' END
      WHEN i.revoked_at IS NOT NULL THEN 'revoked'
      WHEN i.expires_at <= now() THEN 'expired'
      ELSE 'open'
    END,
    least(a.access_ends_at, a.deleted_at)
  FROM public.invites i LEFT JOIN public.accounts a ON a.id = i.used_by
  WHERE public.is_administrator() ORDER BY i.created_at DESC, i.id
$$;

-- Repeating it changes nothing. The caller stops the unfinished tasks afterwards.
CREATE FUNCTION revoke_invite(wanted uuid) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  invite public.invites;
  account public.accounts;
BEGIN
  -- Whoever redeems the invite in this moment is either first, or finds it revoked.
  SELECT * INTO invite FROM public.invites WHERE id = wanted FOR UPDATE;
  -- All administrators at once, so that two of them cannot end each other.
  PERFORM FROM public.accounts WHERE role = 'admin' AND status = 'active' ORDER BY id FOR UPDATE;
  IF NOT public.is_administrator() THEN RETURN 'not_an_admin'; END IF;
  IF invite.id IS NULL THEN RETURN 'not_found'; END IF;
  IF invite.used_by IS NULL THEN
    IF invite.revoked_at IS NULL THEN
      UPDATE public.invites SET revoked_at = clock_timestamp() WHERE id = wanted;
      INSERT INTO public.audit_events (actor_id, action, resource_id)
        VALUES (public.current_account(), 'invite.revoked', wanted);
    END IF;
    RETURN 'done';
  END IF;
  -- Waits for a reservation of this person that is being stored.
  SELECT * INTO account FROM public.accounts WHERE id = invite.used_by FOR UPDATE;
  IF account.status <> 'active' OR account.access_revoked_at IS NOT NULL THEN RETURN 'done'; END IF;
  IF account.role = 'admin' AND NOT EXISTS (
    SELECT FROM public.accounts
    WHERE role = 'admin' AND status = 'active' AND access_ends_at IS NULL AND id <> account.id
  ) THEN
    RETURN 'last_administrator';
  END IF;
  -- An access that is over already keeps its end, so its content is not kept longer.
  UPDATE public.accounts SET access_revoked_at = clock_timestamp(),
    access_ends_at = least(access_ends_at, clock_timestamp()) WHERE id = account.id;
  DELETE FROM auth.session WHERE "userId" = account.id;
  INSERT INTO public.audit_events (actor_id, action, resource_id)
    VALUES (public.current_account(), 'access.revoked', wanted);
  RETURN 'done';
END
$$;

-- Unfinished tasks of people whose access has ended. IDs only, like unfinished_runs().
CREATE FUNCTION runs_without_access() RETURNS TABLE (run_id uuid, owner_id uuid)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT runs.id, runs.owner_id FROM public.runs JOIN public.accounts ON accounts.id = runs.owner_id
  WHERE finished_at IS NULL AND access_ends_at <= clock_timestamp()
  ORDER BY runs.created_at, runs.id
$$;

-- Request IDs -----------------------------------------------------------------------------

-- The kind of an ID from before its question is stored anywhere. Once a task has used it, the task
-- itself says the same for ever.
CREATE TABLE request_ids (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  client_request_id uuid NOT NULL,
  is_temporary boolean NOT NULL,
  reserved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, client_request_id)
);
CREATE INDEX ON request_ids (reserved_at);
ALTER TABLE request_ids ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON request_ids USING (owner_id = current_account());
GRANT SELECT, INSERT, DELETE ON request_ids TO aihub_app;

CREATE FUNCTION forget_request_ids(age_seconds integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM public.request_ids WHERE reserved_at < now() - make_interval(secs => age_seconds)
$$;

REVOKE ALL ON FUNCTION is_administrator(), ledger_differences(), held_reservations(),
  reservation_owner(uuid), list_invites(), revoke_invite(uuid), runs_without_access(),
  forget_request_ids(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION is_administrator(), ledger_differences(), held_reservations(),
  reservation_owner(uuid), list_invites(), revoke_invite(uuid), runs_without_access(),
  forget_request_ids(integer) TO aihub_app;
