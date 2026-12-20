begin;
-- Live order tracking: while a delivery is on the way, the assigned driver's phone sends its position
-- (through oms-api, every ~15 s) and the customer's tracking screen shows how far away the driver is.
-- One row per order, overwritten on each ping. Only the server (service_role) can read or write it.
create table if not exists public.driver_locations (
 order_id uuid primary key references public.orders(id) on delete cascade,
 driver_id uuid not null references auth.users(id) on delete cascade,
 latitude double precision not null check (latitude between -90 and 90),
 longitude double precision not null check (longitude between -180 and 180),
 accuracy_m real check (accuracy_m is null or accuracy_m >= 0),
 updated_at timestamptz not null default now()
);
alter table public.driver_locations enable row level security;
revoke all on public.driver_locations from public,anon,authenticated;
grant all on public.driver_locations to service_role;

-- A ping is accepted only from the driver assigned to that order, and only while it is out for delivery.
create or replace function public.oms_driver_ping(p_order uuid,p_driver uuid,p_lat double precision,p_lng double precision,p_accuracy real default null)
returns void language plpgsql security invoker set search_path='' as $$
declare o public.orders;
begin
 if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
  raise exception 'Invalid location';
 end if;
 select * into o from public.orders where id=p_order;
 if not found or o.order_type<>'delivery' or o.assigned_driver is distinct from p_driver then
  raise exception 'This delivery is not assigned to you';
 end if;
 if o.order_status<>'out_for_delivery' then raise exception 'This delivery is not on the way'; end if;
 insert into public.driver_locations(order_id,driver_id,latitude,longitude,accuracy_m,updated_at)
  values(p_order,p_driver,p_lat,p_lng,case when p_accuracy>=0 then p_accuracy end,now())
  on conflict (order_id) do update set driver_id=excluded.driver_id,latitude=excluded.latitude,
   longitude=excluded.longitude,accuracy_m=excluded.accuracy_m,updated_at=excluded.updated_at;
end $$;
revoke all on function public.oms_driver_ping(uuid,uuid,double precision,double precision,real) from public,anon,authenticated;
grant execute on function public.oms_driver_ping(uuid,uuid,double precision,double precision,real) to service_role;

-- The position is forgotten as soon as the order is no longer on the way (delivered, cancelled, moved
-- back) or is handed to another driver.
create or replace function public.oms_forget_driver_location()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.order_status is distinct from 'out_for_delivery' or new.assigned_driver is distinct from old.assigned_driver then
  delete from public.driver_locations where order_id=new.id;
 end if;
 return new;
end $$;
revoke all on function public.oms_forget_driver_location() from public,anon,authenticated;
drop trigger if exists oms_forget_driver_location on public.orders;
create trigger oms_forget_driver_location after update of order_status,assigned_driver on public.orders
 for each row execute function public.oms_forget_driver_location();
commit;
