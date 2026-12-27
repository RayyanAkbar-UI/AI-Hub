-- QA-G6-04: ending an access, a pause and the start of a task could wait for each other in a circle.
-- The end held the row of the administrator so firmly that the pause could not name them in
-- audit_events. No ID changes here, so a weaker lock is enough. It still excludes every other end
-- and every start, but no longer a mere reference to the account. The rest is as in 0006.
CREATE OR REPLACE FUNCTION revoke_invite(wanted uuid) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  invite public.invites;
  account public.accounts;
BEGIN
  -- Whoever redeems the invite in this moment is either first, or finds it revoked.
  SELECT * INTO invite FROM public.invites WHERE id = wanted FOR UPDATE;
  -- All administrators at once, so that two of them cannot end each other.
  PERFORM FROM public.accounts WHERE role = 'admin' AND status = 'active' ORDER BY id
    FOR NO KEY UPDATE;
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
  SELECT * INTO account FROM public.accounts WHERE id = invite.used_by FOR NO KEY UPDATE;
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
