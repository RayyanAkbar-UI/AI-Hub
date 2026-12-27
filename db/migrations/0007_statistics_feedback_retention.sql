-- Usage statistics with consent, voluntary feedback, and what is deleted after its time.
-- See ADR-026.

-- Usage statistics --------------------------------------------------------------------------

-- Not in `consents`, whose rows are kept after the account is deleted. These are not.
CREATE TABLE statistics_consents (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES accounts (id),
  consent_version text NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 50),
  displayed_locale text NOT NULL CHECK (displayed_locale IN ('id', 'en')),
  -- Not now(), which can be earlier than a task that was stored while this waited for its lock.
  granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  revoked_at timestamptz
);
CREATE INDEX ON statistics_consents (owner_id, id);
CREATE UNIQUE INDEX one_active_statistics_consent ON statistics_consents (owner_id)
  WHERE revoked_at IS NULL;
ALTER TABLE statistics_consents ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON statistics_consents USING (owner_id = current_account());
GRANT SELECT, INSERT, DELETE, UPDATE (revoked_at) ON statistics_consents TO aihub_app;

-- The only link between a random number and an account. No role of the server may read it. Only the
-- functions below do.
CREATE TABLE statistics_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL UNIQUE REFERENCES accounts (id),
  since timestamptz NOT NULL
);
-- Only the fields of the contract. Whatever is not here cannot be counted.
CREATE TABLE usage_statistics (
  participant_id uuid NOT NULL REFERENCES statistics_participants (id) ON DELETE CASCADE,
  day date NOT NULL,
  mode text NOT NULL CHECK (mode IN ('mock', 'local', 'live')),
  task_type text NOT NULL CHECK (task_type IN ('ask', 'compare', 'council', 'create', 'research',
    'studio', 'agent', 'code', 'voice', 'automation')),
  outcome text NOT NULL CHECK (outcome IN ('completed', 'failed', 'cancelled')),
  seconds bigint NOT NULL CHECK (seconds >= 0),
  credits bigint NOT NULL CHECK (credits >= 0)
);
CREATE INDEX ON usage_statistics (participant_id);
CREATE INDEX ON usage_statistics (day);
ALTER TABLE statistics_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_statistics ENABLE ROW LEVEL SECURITY;

-- The functions run with the rights of the owner, because no role of the server may touch the two
-- tables. Each does one narrow thing.

-- Deletes everything that was counted about this person, together with the number.
CREATE FUNCTION leave_statistics() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM public.statistics_participants WHERE owner_id = public.current_account()
$$;

-- Gives a new number, and only to somebody whose consent is stored.
CREATE FUNCTION join_statistics() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  INSERT INTO public.statistics_participants (owner_id, since)
  SELECT owner_id, granted_at FROM public.statistics_consents
  WHERE owner_id = public.current_account() AND revoked_at IS NULL
$$;

-- Counts a task of this person that has just ended, if it began under the consent that is active
-- now. The lock on the number makes a withdrawal wait for this, and then delete it, or this for the
-- withdrawal, and then there is nothing to count under. The server runs simulated tasks only.
CREATE FUNCTION count_run(wanted uuid) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH participant AS (
    SELECT id, since FROM public.statistics_participants
    WHERE owner_id = public.current_account() FOR KEY SHARE
  )
  INSERT INTO public.usage_statistics
    (participant_id, day, mode, task_type, outcome, seconds, credits)
  SELECT participant.id, (runs.finished_at AT TIME ZONE 'UTC')::date, 'mock', runs.task_type,
    runs.status,
    coalesce(greatest(0, round(extract(epoch FROM runs.finished_at - runs.dispatched_at))), 0),
    coalesce(reservations.settled_amount, 0)
  FROM participant CROSS JOIN public.runs
    JOIN public.reservations ON reservations.run_id = runs.id
  WHERE runs.id = wanted AND runs.owner_id = public.current_account()
    AND runs.finished_at IS NOT NULL AND NOT runs.is_temporary
    AND runs.created_at > participant.since
$$;

-- For the export.
CREATE FUNCTION own_statistics()
  RETURNS TABLE (participant_id uuid, day date, mode text, task_type text, outcome text,
    seconds bigint, credits bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.* FROM public.usage_statistics s
    JOIN public.statistics_participants p ON p.id = s.participant_id
  WHERE p.owner_id = public.current_account() ORDER BY s.day, s.task_type, s.outcome
$$;

-- How many testers take part. Not how many did something, which would be a grand total.
CREATE FUNCTION count_participants() RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*) FROM public.statistics_participants p
    JOIN public.accounts a ON a.id = p.owner_id
  WHERE a.role = 'tester' AND public.is_administrator()
$$;

-- A row needs 3 different people of its own, and the caller cannot ask for fewer. Administrators do
-- not count, because they know what they did themselves. The day that is not over is left out, so
-- that nobody can watch a total change with each task.
CREATE FUNCTION summarize_statistics()
  RETURNS TABLE (task_type text, outcome text, people bigint, count bigint, credits bigint,
    median_seconds bigint)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT s.task_type, s.outcome, count(DISTINCT s.participant_id), count(*),
    sum(s.credits)::bigint, round(percentile_cont(0.5) WITHIN GROUP (ORDER BY s.seconds))::bigint
  FROM public.usage_statistics s
    JOIN public.statistics_participants p ON p.id = s.participant_id
    JOIN public.accounts a ON a.id = p.owner_id
  WHERE a.role = 'tester' AND s.day < (now() AT TIME ZONE 'UTC')::date
    AND public.is_administrator()
  GROUP BY s.task_type, s.outcome HAVING count(DISTINCT s.participant_id) >= 3
  ORDER BY s.task_type, s.outcome
$$;

-- Feedback ----------------------------------------------------------------------------------

CREATE TABLE feedback (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  id uuid NOT NULL,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text text NOT NULL CHECK (char_length(text) <= 2000),
  -- The text that said who reads it, and the language on the screen.
  consent_version text NOT NULL CHECK (char_length(consent_version) BETWEEN 1 AND 50),
  displayed_locale text NOT NULL CHECK (displayed_locale IN ('id', 'en')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id)
);
ALTER TABLE feedback ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON feedback USING (owner_id = current_account());
GRANT SELECT, INSERT, DELETE ON feedback TO aihub_app;

-- A deleted ID stays used, so that a repeated request does not bring the feedback back.
ALTER TABLE deleted_items DROP CONSTRAINT deleted_items_kind_check;
ALTER TABLE deleted_items ADD CONSTRAINT deleted_items_kind_check
  CHECK (kind IN ('project', 'note', 'file', 'artifact', 'instruction', 'feedback'));

-- Without the person and the time. The order within a day comes from a hash and says nothing about
-- who sent it or when.
CREATE FUNCTION list_feedback() RETURNS TABLE (id uuid, rating smallint, text text, day date)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT f.id, f.rating, f.text, (f.created_at AT TIME ZONE 'UTC')::date
  FROM public.feedback f WHERE public.is_administrator()
  ORDER BY 4 DESC, public.hash_of_id(f.id)
$$;

-- Retention ---------------------------------------------------------------------------------

-- A statistic has a day and no time, so it stays until the whole of its last day is this old.
CREATE FUNCTION forget_statistics(age_days integer) RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  DELETE FROM public.usage_statistics WHERE day < (now() AT TIME ZONE 'UTC')::date - age_days
$$;

-- Accounts whose access ended this long ago and that still have their content. IDs only.
CREATE FUNCTION accounts_past_access(age_days integer) RETURNS TABLE (owner_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT id FROM public.accounts
  WHERE status = 'active' AND access_ends_at <= now() - make_interval(hours => age_days * 24)
  ORDER BY access_ends_at, id
$$;

REVOKE ALL ON FUNCTION leave_statistics(), join_statistics(), count_run(uuid), own_statistics(),
  count_participants(), summarize_statistics(), list_feedback(), forget_statistics(integer),
  accounts_past_access(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION leave_statistics(), join_statistics(), count_run(uuid), own_statistics(),
  count_participants(), summarize_statistics(), list_feedback(), forget_statistics(integer),
  accounts_past_access(integer) TO aihub_app;
