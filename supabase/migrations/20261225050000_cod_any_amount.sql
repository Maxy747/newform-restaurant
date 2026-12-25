begin;
-- Cash on delivery for any amount: drops the Rs 799 minimum. The admin's on/off switch
-- (checkout_settings.cod_enabled) is still checked on every order. Safe to re-run.
alter table public.orders drop constraint if exists cod_minimum_total;
do $$
declare definition text; updated text;
begin
 select pg_get_functiondef('public.oms_create_order_base(uuid,uuid,text,jsonb,jsonb,text)'::regprocedure) into definition;
 updated=regexp_replace(definition,'\s*if subtotal\+tax<799 then raise exception ''[^'']*''; end if;','');
 if updated ~ 'subtotal\+tax\s*<' then raise exception 'COD minimum is still in oms_create_order_base'; end if;
 if position('cod_enabled' in updated)=0 then raise exception 'COD switch check not found in oms_create_order_base'; end if;
 if updated<>definition then execute updated; end if;
end $$;
commit;
