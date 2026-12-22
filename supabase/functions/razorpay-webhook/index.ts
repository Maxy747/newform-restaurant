import {db,checked,rpc,razorpay} from '../_shared/server.js';
import {validHmac,sha256} from '../_shared/security.js';
import {providerPaymentStatus,refundStatus,refundSteps} from '../_shared/refunds.js';
Deno.serve(async req=>{
 if(req.method!=='POST') return new Response('Method not allowed',{status:405});
 const raw=await req.text();
 if(raw.length>100000) return new Response('Too large',{status:413});
 if(!await validHmac(raw,req.headers.get('x-razorpay-signature'),Deno.env.get('RAZORPAY_WEBHOOK_SECRET'))) return new Response('Invalid signature',{status:401});
 try {
  const event=JSON.parse(raw);
  if(!['payment.captured','payment.failed','refund.processed','refund.failed'].includes(event.event)) return Response.json({received:true});
  const paymentId=event.payload?.payment?.entity?.id||event.payload?.refund?.entity?.payment_id;
  if(!/^pay_[a-zA-Z0-9]+$/.test(paymentId||'')) return new Response('Invalid payment',{status:400});
  // Refunds started from Admin have a row to settle; Dashboard refunds don't and only update the payment below.
  const refundId=event.payload?.refund?.entity?.id;
  if(event.event.startsWith('refund.')&&/^rfnd_[a-zA-Z0-9]+$/.test(refundId||'')) {
   const refund=await razorpay('refunds/'+refundId);
   if(refund.payment_id!==paymentId) return new Response('Invalid refund',{status:400});
   await rpc('oms_record_refund',{p_refund:null,p_rz_refund:refund.id,p_status:refundStatus(refund),p_failure:refund.status==='failed'?'Razorpay reported the refund as failed':null});
  }
  // Read canonical provider state: handle retries and events delivered out of order.
  const p=await razorpay('payments/'+paymentId);
  const status=providerPaymentStatus(p);
  if(status) await rpc('oms_apply_payment',{p_event:req.headers.get('x-razorpay-event-id')||await sha256(raw),p_rz_order:p.order_id,p_payment:p.id,p_amount:p.amount,p_currency:p.currency,p_status:status,p_refunded:p.amount_refunded||0});
  // Money that arrives after the order was cancelled goes straight back. Unconfirmed refunds answer 500 so Razorpay
  // sends the event again, which finishes the same refund.
  if(status&&status!=='failed') {
   const paid=checked(await db.from('payments').select('order_id').eq('razorpay_order_id',p.order_id).maybeSingle());
   const refund=paid&&await refundSteps({razorpay,rpc}).refundCancelled(paid.order_id);
   if(refund?.status==='requested') throw new Error('Refund not confirmed yet');
  }
  return Response.json({received:true});
 } catch(error) {
  console.error('payment.webhook_failed',{message:error instanceof Error?error.message:'Unknown error'});
  return new Response('Retry required',{status:500});
 }
});
