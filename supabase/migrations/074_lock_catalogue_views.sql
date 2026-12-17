-- SECURITY: make the public catalogue views read-only.
--
-- videos_catalogue and live_classes_catalogue (051, 059) are SECURITY DEFINER views
-- (security_invoker = false) on purpose: they let anyone list published videos and
-- classes WITHOUT the secret columns (streamable_url, meet_url, replay URLs), while the
-- base tables stay gated by RLS. That design is kept as-is.
--
-- The problem: Supabase's default privileges gave anon and authenticated ALL privileges
-- on these views, not just the SELECT that 051/059 granted. videos_catalogue is a simple
-- single-table view, so Postgres makes it auto-updatable, and writes through a definer
-- view run as its owner (postgres, which bypasses RLS). Anyone holding the public anon key
-- could therefore UPDATE/INSERT/DELETE published videos through /rest/v1/videos_catalogue
-- without logging in. live_classes_catalogue is not auto-updatable (it has a join), but
-- carries the same excess grants.
--
-- Fix: revoke everything except SELECT. The app only ever reads these views; all writes
-- go to the base tables, where admin RLS policies apply. Nobody loses read access.

revoke insert, update, delete, truncate, references, trigger
  on public.videos_catalogue, public.live_classes_catalogue
  from anon, authenticated, public;

grant select on public.videos_catalogue, public.live_classes_catalogue to anon, authenticated;
