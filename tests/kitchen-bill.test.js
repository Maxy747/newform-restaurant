import test from 'node:test';
import assert from 'node:assert/strict';
import {kitchenStep,entrySteps} from '../admin-policy.js';
import {kitchenBillHTML} from '../kitchen-bill.js';
import {nextStatuses} from '../oms-policy.js';
import {applyChanges} from '../outbox.js';

const order=(status,extra={})=>({id:'o1',order_status:status,order_type:'takeaway',payment_method:'cash',payment_status:'pending',created_at:'2026-12-21T07:30:00Z',daily_number:12,
 items:[{name:'Chicken Mandhi',portion:'half',quantity:2,price:450},{name:'Lime <Soda>',portion:'single',quantity:1,price:60}],...extra});

test('confirming a new order sends it to the kitchen with a printed bill',()=>{
 const o=order('new');
 assert.deepEqual(kitchenStep(o,nextStatuses(o,'staff')),{status:'preparing',via:['confirmed'],label:'Confirm & send to kitchen',print:true});
 const counter=order('confirmed');
 assert.deepEqual(kitchenStep(counter,nextStatuses(counter,'admin')),{status:'preparing',via:[],label:'Send to kitchen',print:true});
});

test('food back from the kitchen is checked against the bill, then marked ready',()=>{
 const o=order('preparing');
 assert.equal(kitchenStep(o,nextStatuses(o,'staff')).status,'ready');
 assert.equal(kitchenStep(o,nextStatuses(o,'staff')).check,true);
});

test('no kitchen step where the role or payment does not allow the move',()=>{
 assert.equal(kitchenStep(order('ready'),nextStatuses(order('ready'),'staff')),null);
 const unpaid=order('new',{payment_method:'razorpay',payment_status:'pending'});
 assert.equal(kitchenStep(unpaid,nextStatuses(unpaid,'staff')),null);
 assert.equal(kitchenStep(order('new',{order_type:'delivery'}),nextStatuses(order('new',{order_type:'delivery'}),'delivery','d1')),null);
});

test('an outbox entry sends its pass-through steps first and shows the final state at once',()=>{
 assert.deepEqual(entrySteps({status:'preparing',via:['confirmed']}),['confirmed','preparing']);
 assert.deepEqual(entrySteps({status:'ready',via:null}),['ready']);
 assert.deepEqual(entrySteps({cash:true,status:null}),[]);
 const shown=applyChanges(order('new'),[{kind:'change',orderId:'o1',state:'queued',seq:1,status:'preparing',via:['confirmed']}]);
 assert.equal(shown.order_status,'preparing');
});

test('kitchen bill lists items and quantities with no amounts',()=>{
 const html=kitchenBillHTML(order('new',{order_type:'dine_in',table_number:'4',customer_name:'Asha'}),new Date('2026-12-21T07:31:00Z'));
 assert.match(html,/Order #12/);
 assert.match(html,/Dine in · Table 4/);
 assert.match(html,/Chicken Mandhi <small>\(half\)<\/small><\/td><td>2</);
 assert.match(html,/Lime &lt;Soda&gt;/);
 assert.match(html,/2 items · 3 qty/);
 assert.doesNotMatch(html,/₹|450|60\b|Total/);
});
