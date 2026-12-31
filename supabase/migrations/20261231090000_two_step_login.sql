-- Two-step login: menu, category and photo edits go straight to the database, so they need the same check
-- as oms-api: a login with an authenticator app counts only once its code was entered (aal2).
-- Logins without one are unaffected.
create or replace function public.oms_i_can(p_cap text) returns boolean
language sql stable security definer set search_path='' as $$
 select public.oms_actor_can((select auth.uid()), p_cap)
  and (coalesce((select auth.jwt())->>'aal','aal1')='aal2'
   or not exists(select 1 from auth.mfa_factors f where f.user_id=(select auth.uid()) and f.status='verified'))
$$;
revoke execute on function public.oms_i_can(text) from public, anon;
grant execute on function public.oms_i_can(text) to authenticated, service_role;
