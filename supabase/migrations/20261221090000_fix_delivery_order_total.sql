begin;
-- Fix: every delivery order failed with 'column reference "total" is ambiguous'.
-- 20261028220000_prepay_and_advance declared a variable named "total" in oms_create_order, and the
-- delivery-fee update ("total=total+q.fee") could mean that variable or orders.total, so PostgreSQL
-- refused it. Same function, with the variables renamed (v_total, v_due) and the column qualified.
create or replace function public.oms_create_order(p_user uuid,p_request uuid,p_token_hash text,p_customer jsonb,p_items jsonb,p_method text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare q public.delivery_quotes; oid uuid; existing uuid; s public.checkout_settings; kind text=p_customer->>'order_type';
 plan text=coalesce(nullif(p_customer->>'pay_plan',''),'full'); upfront boolean; base_method text; v_total numeric; v_due numeric;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
 select id into existing from public.orders where request_id=p_request;
 if existing is not null then
  return public.oms_create_order_base(p_user,p_request,p_token_hash,p_customer,p_items,case when p_method in ('upi','razorpay') then 'whatsapp' else p_method end);
 end if;
 select * into s from public.checkout_settings where id;
 if plan not in ('full','advance') then raise exception 'Invalid payment plan'; end if;
 upfront = p_method in ('razorpay','upi');
 if coalesce(s.prepay_required,false) then
  if not upfront then raise exception 'Pay by UPI or online to place this order'; end if;
  if plan='advance' and not coalesce(s.partial_payment,false) then raise exception 'Partial payment is not available right now'; end if;
 else
  if p_method='upi' then raise exception 'Invalid payment method'; end if;
  plan='full';
 end if;
 if p_method='upi' and s.upi_id is null then raise exception 'UPI payment is not set up yet. Please contact the restaurant.'; end if;
 -- The base checks run with the method for what's left to pay: COD/counter for an advance,
 -- WhatsApp (no cash rules) for a full UPI payment.
 base_method = case when plan='advance' then case when kind='delivery' then 'cod' else 'cash' end
  when p_method='upi' then 'whatsapp' else p_method end;
 if kind='delivery' then
  select * into q from public.delivery_quotes where id=(p_customer->>'quote_id')::uuid for update;
  if not found or q.expires_at<now() or q.order_id is not null or q.user_id is distinct from p_user then
   raise exception 'Delivery quote expired. Calculate delivery again.';
  end if;
 end if;
 oid=public.oms_create_order_base(p_user,p_request,p_token_hash,p_customer,p_items,base_method);
 if q.id is not null then
  update public.orders o set delivery_fee=q.fee,delivery_distance_m=q.distance_m,
   delivery_latitude=q.latitude,delivery_longitude=q.longitude,total=o.total+q.fee where o.id=oid;
  update public.payments set amount_paise=amount_paise+round(q.fee*100) where order_id=oid;
  update public.delivery_quotes set order_id=oid where id=q.id;
 end if;
 if upfront and coalesce(s.prepay_required,false) then
  select o.total into v_total from public.orders o where o.id=oid;
  v_due = case when plan='advance' then least(v_total, ceil(v_total*s.advance_percent/100.0)) else v_total end;
  update public.orders set advance_due=v_due, advance_method=p_method, order_status='awaiting_payment',
   payment_method=case when plan='advance' then base_method else p_method end where id=oid;
  -- An online advance gets its own payment row for that amount (a full online payment already has one).
  if p_method='razorpay' and plan='advance' then
   insert into public.payments(order_id,amount_paise) values(oid,round(v_due*100));
  end if;
  insert into public.order_events(order_id,actor_id,event_type,detail) values(oid,p_user,'payment.requested',
   case when plan='advance' then 'Advance of ₹'||trim_scale(v_due)||' requested' else 'Payment of ₹'||trim_scale(v_due)||' requested' end);
 end if;
 return oid;
end $$;
revoke all on function public.oms_create_order(uuid,uuid,text,jsonb,jsonb,text) from public,anon,authenticated;
grant execute on function public.oms_create_order(uuid,uuid,text,jsonb,jsonb,text) to service_role;
commit;
