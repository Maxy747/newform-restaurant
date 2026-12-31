import {createClient} from 'npm:@supabase/supabase-js@2.112.4';
import {publicDbMessage} from './security.js';
export const db=createClient(Deno.env.get('SUPABASE_URL'),Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
export function checked(result) {
  if(!result.error) return result.data;
  if(result.error.code!=='P0001') console.error('db.failed',{code:result.error.code,message:result.error.message});
  throw new Error(publicDbMessage(result.error));
}
export const rpc=async(name,args)=>checked(await db.rpc(name,args));
export const paymentConfigured=()=> Boolean(Deno.env.get('RAZORPAY_KEY_ID')&&Deno.env.get('RAZORPAY_KEY_SECRET')&&Deno.env.get('RAZORPAY_WEBHOOK_SECRET'));
export async function razorpay(path,options={}) {
  if(!paymentConfigured()) throw new Error('Online payment setup is pending. Choose cash or WhatsApp.');
  const response=await fetch('https://api.razorpay.com/v1/'+path,{...options,headers:{Authorization:'Basic '+btoa(Deno.env.get('RAZORPAY_KEY_ID')+':'+Deno.env.get('RAZORPAY_KEY_SECRET')),'Content-Type':'application/json'},signal:AbortSignal.timeout(15000)});
  if(!response.ok) {
   // status/description let callers tell a refusal (4xx) from an outage; the message stays customer-safe.
   const detail=await response.json().catch(()=>null);
   throw Object.assign(new Error('Payment provider unavailable. Please retry or contact the restaurant.'),{status:response.status,description:String(detail?.error?.description||'').slice(0,300)});
  }
  return response.json();
}
