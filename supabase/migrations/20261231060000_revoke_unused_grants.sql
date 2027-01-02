begin;
-- Defence in depth, after 20261107090000_tidy_write_grants: visitors and signed-in customers still held
-- TRUNCATE, REFERENCES and TRIGGER on these tables from the project defaults. The API offers no way to use
-- them, but row-level security does not cover TRUNCATE, so they shouldn't exist. Safe to re-run.
do $$
declare t text;
begin
 foreach t in array array['menu_items','order_signals','orders','profiles','restaurant_roles','site_owners'] loop
  if to_regclass('public.'||t) is not null then
   execute format('revoke truncate, references, trigger on public.%I from anon, authenticated', t);
  end if;
 end loop;
 -- Nobody deletes a profile through the API (there is no policy for it).
 if to_regclass('public.profiles') is not null then
  revoke delete on public.profiles from authenticated;
 end if;
end $$;
commit;
