-- SECURITY: admin rights require a two-factor (AAL2) session.
--
-- Admin accounts now enrol an authenticator app (TOTP) and enter a code each session
-- (app/(auth)/mfa). The app enforces that in the admin layout and admin API routes; this
-- migration enforces it in the database too, so a stolen admin password (an AAL1 session)
-- cannot be used to read or change admin data straight through the Supabase API.
--
-- public.is_admin() backs ~35 RLS policies, the storage policies and the
-- prevent_profile_privilege_escalation trigger, so changing it covers all of them.
-- The service role is unaffected: it bypasses RLS, and the trigger lets it through first.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
     and exists (
       select 1 from public.profiles
       where id = auth.uid() and role = 'admin'
     )
$$;

-- blog_posts checked the admin role inline, bypassing is_admin(); route it through the
-- same gate so it gets the AAL2 requirement as well.
drop policy if exists "blog_posts_admin_all" on public.blog_posts;
create policy "blog_posts_admin_all" on public.blog_posts
  for all
  using (public.is_admin())
  with check (public.is_admin());
