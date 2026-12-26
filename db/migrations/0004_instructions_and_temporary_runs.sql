-- Custom instructions, and runs whose text does not stay. See ADR-019 and ADR-020.

-- They follow the rules of notes, but belong to the person and not to a project.
CREATE TABLE instructions (
  owner_id uuid NOT NULL REFERENCES accounts (id),
  id uuid NOT NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 80),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 4000),
  is_default boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, id)
);
CREATE UNIQUE INDEX one_default_instruction ON instructions (owner_id) WHERE is_default;

ALTER TABLE deleted_items DROP CONSTRAINT deleted_items_kind_check;
ALTER TABLE deleted_items ADD CONSTRAINT deleted_items_kind_check
  CHECK (kind IN ('project', 'note', 'file', 'artifact', 'instruction'));

ALTER TABLE instructions ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON instructions USING (owner_id = current_account());
GRANT SELECT, INSERT, DELETE ON instructions TO aihub_app;
GRANT UPDATE (title, text, is_default, updated_at) ON instructions TO aihub_app;

-- The text of a temporary run is deleted after it has ended. From then on its events have gaps,
-- and `payload_hash` no longer comes from the question, which a hash could confirm to whoever
-- guesses it.
ALTER TABLE runs ADD COLUMN is_temporary boolean NOT NULL DEFAULT false;
ALTER TABLE runs ADD COLUMN content_deleted_at timestamptz;
ALTER TABLE runs ADD CONSTRAINT only_temporary_content_is_deleted
  CHECK (content_deleted_at IS NULL OR (is_temporary AND finished_at IS NOT NULL));
CREATE FUNCTION hash_of_id(id uuid) RETURNS text LANGUAGE sql IMMUTABLE
  SET search_path = pg_catalog AS $$
  SELECT encode(sha256(convert_to(id::text, 'UTF8')), 'hex')
$$;
CREATE INDEX temporary_runs_with_content ON runs (finished_at)
  WHERE is_temporary AND content_deleted_at IS NULL;

-- The two functions below run with the rights of the owner, because the server has to clean up for
-- everybody. Each does one narrow thing, and none returns more than IDs.

CREATE FUNCTION due_temporary_runs(age_seconds integer) RETURNS TABLE (run_id uuid, owner_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT id, runs.owner_id FROM public.runs
  WHERE is_temporary AND content_deleted_at IS NULL
    AND finished_at <= now() - make_interval(secs => age_seconds)
  ORDER BY finished_at, id
$$;

-- An expired estimate holds a hash of the question for nothing. The row stays until the person asks
-- for the next one, so that a late start still learns that the estimate has expired.
CREATE FUNCTION forget_expired_estimates() RETURNS void
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  UPDATE public.estimates SET payload_hash = public.hash_of_id(id)
  WHERE expires_at < now() AND payload_hash <> public.hash_of_id(id)
$$;

REVOKE ALL ON FUNCTION due_temporary_runs(integer), forget_expired_estimates() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION due_temporary_runs(integer), forget_expired_estimates() TO aihub_app;
