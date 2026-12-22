begin;
-- Customers can cancel their own order until the restaurant confirms it, as long as nothing has been paid.
-- oms-api checks that the caller owns the order (account or tracking key) before calling this. Safe to re-run.

-- Lets the staff board say who cancelled.
alter table public.orders add column if not exists cancelled_by_customer boolean not null default false;

create or replace function public.oms_customer_cancel(p_order uuid,p_actor uuid default null) returns void
language plpgsql security invoker set search_path='' as $$
declare o public.orders;
begin
 -- Same row lock as oms_change_order, so a staff confirmation and a customer cancellation can't both win.
 select * into o from public.orders where id=p_order for update;
 if not found then raise exception 'Order not found'; end if;
 if o.order_status='cancelled' then return; end if;
 if o.order_status not in ('new','awaiting_payment') then raise exception 'The restaurant has already confirmed this order, so it can''t be cancelled here.'; end if;
 if o.payment_status='paid' or coalesce(o.advance_paid,0)>0 then raise exception 'This order is already paid. Send the restaurant a message to cancel it.'; end if;
 update public.orders set order_status='cancelled',cancelled_by_customer=true where id=p_order;
 insert into public.order_events(order_id,actor_id,event_type,detail) values(p_order,p_actor,'order.cancelled','Cancelled by customer');
 update public.order_signals set updated_at=clock_timestamp() where order_id=p_order;
end $$;
revoke all on function public.oms_customer_cancel(uuid,uuid) from public,anon,authenticated;
grant execute on function public.oms_customer_cancel(uuid,uuid) to service_role;
commit;
