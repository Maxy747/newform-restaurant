begin;
-- Cancelling an order that was paid online (in full, or an online advance) refunds whatever hasn't been refunded yet.
-- oms-api calls oms_auto_refund after a cancellation, and razorpay-webhook after a payment that lands on an order
-- that was already cancelled. Both then finish the returned rows with Razorpay. Safe to re-run.

alter table public.refunds add column if not exists automatic boolean not null default false;
-- At most one automatic refund per order: if Razorpay refuses it, repeated webhooks must not keep trying.
create unique index if not exists refunds_one_automatic_idx on public.refunds(order_id) where automatic;

-- Claims the automatic refund and returns every refund of this order that Razorpay hasn't confirmed yet, so a retry
-- finishes them. Returns [] when the order isn't cancelled or nothing was paid online. No admin check: staff may
-- cancel orders, and the amount is never chosen by the caller.
create or replace function public.oms_auto_refund(p_order uuid,p_actor uuid default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare p public.payments; reserved bigint; remaining bigint; made uuid;
begin
 -- The payment row lock is shared with oms_request_refund, so the two can't together exceed what was paid.
 select * into p from public.payments where order_id=p_order for update;
 if not found or p.razorpay_payment_id is null or p.status not in ('paid','refunded') then return '[]'::jsonb; end if;
 if not exists(select 1 from public.orders where id=p_order and order_status='cancelled') then return '[]'::jsonb; end if;
 if p.status='paid' then
  select coalesce(sum(amount_paise),0) into reserved from public.refunds where order_id=p_order and status<>'failed';
  remaining=p.amount_paise-greatest(p.refunded_paise,reserved);
  if remaining>0 then
   insert into public.refunds(order_id,request_id,amount_paise,reason,requested_by,automatic)
    values(p_order,gen_random_uuid(),remaining,'Order cancelled',p_actor,true) on conflict do nothing returning id into made;
   if made is not null then
    insert into public.order_events(order_id,actor_id,event_type,detail)
     values(p_order,p_actor,'refund.requested','Refund of ₹'||to_char(remaining/100.0,'FM9999999990.00')||' started automatically: order cancelled');
    update public.order_signals set updated_at=clock_timestamp() where order_id=p_order;
   end if;
  end if;
 end if;
 return (select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('payment_id',p.razorpay_payment_id) order by r.created_at),'[]'::jsonb)
  from public.refunds r where r.order_id=p_order and r.status='requested');
end $$;
revoke all on function public.oms_auto_refund(uuid,uuid) from public,anon,authenticated;
grant execute on function public.oms_auto_refund(uuid,uuid) to service_role;

-- As before, except an online advance can be refunded too (its order's own payment method is cash or COD), so an
-- admin can finish one that Razorpay refused.
create or replace function public.oms_request_refund(p_actor uuid,p_order uuid,p_request uuid,p_amount bigint,p_reason text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare p public.payments; r public.refunds; online boolean; reserved bigint; remaining bigint; why text=btrim(coalesce(p_reason,''));
begin
 if public.oms_actor_role(p_actor) is distinct from 'admin' then raise exception 'Admin access required'; end if;
 if p_request is null then raise exception 'Invalid refund request'; end if;
 select * into p from public.payments where order_id=p_order for update;
 if not found then raise exception 'Only orders paid online can be refunded here'; end if;
 select * into r from public.refunds where request_id=p_request;
 if found then
  if r.order_id<>p_order or r.amount_paise<>p_amount then raise exception 'This refund request was already used. Reopen the refund form.'; end if;
  return to_jsonb(r)||jsonb_build_object('payment_id',p.razorpay_payment_id);
 end if;
 select payment_method='razorpay' or advance_method is not distinct from 'razorpay' into online from public.orders where id=p_order;
 if online is not true then raise exception 'Only orders paid online can be refunded here'; end if;
 if p.status='refunded' then raise exception 'This payment has already been fully refunded'; end if;
 if p.status<>'paid' or p.razorpay_payment_id is null then raise exception 'Only paid online orders can be refunded'; end if;
 if p_amount is null or p_amount<=0 then raise exception 'Enter the amount to refund'; end if;
 if char_length(why)<3 or char_length(why)>200 then raise exception 'Give a short reason (3 to 200 characters)'; end if;
 -- Refunds made directly in the Razorpay Dashboard only show up in refunded_paise, so use whichever is larger.
 select coalesce(sum(amount_paise),0) into reserved from public.refunds where order_id=p_order and status<>'failed';
 remaining=p.amount_paise-greatest(p.refunded_paise,reserved);
 if remaining<=0 then raise exception 'Nothing is left to refund on this order'; end if;
 if p_amount>remaining then raise exception 'You can refund up to ₹%',to_char(remaining/100.0,'FM9999999990.00'); end if;
 insert into public.refunds(order_id,request_id,amount_paise,reason,requested_by) values(p_order,p_request,p_amount,why,p_actor) returning * into r;
 insert into public.order_events(order_id,actor_id,event_type,detail)
  values(p_order,p_actor,'refund.requested','Refund of ₹'||to_char(p_amount/100.0,'FM9999999990.00')||' requested: '||why);
 update public.order_signals set updated_at=clock_timestamp() where order_id=p_order;
 return to_jsonb(r)||jsonb_build_object('payment_id',p.razorpay_payment_id);
end $$;
revoke all on function public.oms_request_refund(uuid,uuid,uuid,bigint,text) from public,anon,authenticated;
grant execute on function public.oms_request_refund(uuid,uuid,uuid,bigint,text) to service_role;
commit;
