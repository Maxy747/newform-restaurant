begin;
-- Delivery location is a map pin now (address search removed). Customers keep their pin with their
-- saved address, and staff can move an order's pin when a customer phones with a correction.
alter table public.profiles add column if not exists default_lat double precision check (default_lat between -90 and 90);
alter table public.profiles add column if not exists default_lng double precision check (default_lng between -180 and 180);
grant update(default_lat,default_lng) on public.profiles to authenticated;

create or replace function public.oms_move_delivery_pin(p_id uuid,p_actor uuid,p_lat double precision,p_lng double precision)
returns void language plpgsql security invoker set search_path='' as $$
declare o public.orders;
begin
 if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
  raise exception 'Choose a valid delivery location';
 end if;
 select * into o from public.orders where id=p_id for update;
 if not found then raise exception 'Order not found'; end if;
 if o.order_type<>'delivery' then raise exception 'Only delivery orders have a pin'; end if;
 if o.order_status in ('completed','cancelled') then raise exception 'This order is closed'; end if;
 -- The fee agreed at checkout stays; only where the rider goes changes.
 update public.orders set delivery_latitude=p_lat,delivery_longitude=p_lng where id=p_id;
 insert into public.order_events(order_id,actor_id,event_type,detail)
  values(p_id,p_actor,'delivery.pin_moved','Delivery pin moved');
end $$;
revoke all on function public.oms_move_delivery_pin(uuid,uuid,double precision,double precision) from public,anon,authenticated;
grant execute on function public.oms_move_delivery_pin(uuid,uuid,double precision,double precision) to service_role;
commit;
