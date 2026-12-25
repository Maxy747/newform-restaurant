import test from 'node:test';
import assert from 'node:assert/strict';
import {groupOrders,findNewOrders,customerCancelled,staleBoard,ageLabel,buildMenuRow,menuPrices} from '../admin-policy.js';
import {cashOption,stepTimes,trackingCopy,deliveryEta} from '../oms-policy.js';
import {createLocationSharer} from '../live-location.js';
import {createOmsApi} from '../oms-client.js';
import {readFileSync} from 'node:fs';

const order=(id,status,minutesAgo,extra={})=>({id,order_status:status,order_type:'delivery',created_at:new Date(Date.now()-minutesAgo*60000).toISOString(),...extra});

test('board groups active orders by stage, oldest first, and keeps finished ones apart',()=>{
 const {columns,finished}=groupOrders([order('a','new',2),order('b','new',9),order('c','preparing',5),order('d','confirmed',1),order('e','ready',3),order('f','out_for_delivery',4),order('g','completed',30),order('h','awaiting_payment',1)]);
 assert.deepEqual(columns.new.map(o=>o.id),['b','a','h']);
 assert.deepEqual(columns.preparing.map(o=>o.id),['c','d']);
 assert.deepEqual(columns.ready.map(o=>o.id),['e']);
 assert.deepEqual(columns.out.map(o=>o.id),['f']);
 assert.deepEqual(finished.map(o=>o.id),['g']);
});

test('new-order alerts never fire on first load or for orders already seen',()=>{
 const seen=new Set();
 assert.deepEqual(findNewOrders(seen,[order('a','new',1)],false),[]);
 assert.deepEqual(findNewOrders(seen,[order('a','new',1),order('b','new',0),order('c','preparing',0)],true).map(o=>o.id),['b']);
 assert.deepEqual(findNewOrders(seen,[order('a','new',1),order('b','confirmed',0)],true),[]);
});

test('staff hear about an order its customer cancelled once, and not about their own cancellations',()=>{
 const gone=order('a','cancelled',3,{cancelled_by_customer:true}),before=[order('a','new',3),order('b','new',2)];
 assert.deepEqual(customerCancelled(before,[gone,order('b','cancelled',2)]).map(o=>o.id),['a']);
 assert.deepEqual(customerCancelled([gone],[gone]),[]);
 assert.deepEqual(customerCancelled([],[gone]),[],'never seen here while active');
});

test('age labels stay short',()=>{
 const now=Date.parse('2026-10-08T12:00:00Z');
 assert.equal(ageLabel('2026-10-08T11:59:40Z',now),'just now');
 assert.equal(ageLabel('2026-10-08T11:48:00Z',now),'12 min');
 assert.equal(ageLabel('2026-10-08T09:30:00Z',now),'2 h 30 min');
});

test('dish editor validates input and produces a clean menu row',()=>{
 const base={name:'  Chicken Mandhi ',category:'mandhi',diet:'non-veg',available:true};
 assert.deepEqual(buildMenuRow({...base,portionType:'single',price:'240',tag:'',description:''}),
  {name:'Chicken Mandhi',category:'mandhi',diet:'non-veg',tag:null,description:null,portionType:'single',available:true,price:240,pricesJSON:null});
 const multi=buildMenuRow({...base,portionType:'multi',quarter:'240',half:'450',full:'850'});
 assert.deepEqual(multi.pricesJSON,{quarter:240,half:450,full:850});
 assert.equal(multi.price,null);
 assert.throws(()=>buildMenuRow({...base,name:' '}),/dish name/);
 assert.throws(()=>buildMenuRow({...base,portionType:'single',price:'0'}),/price/);
 assert.throws(()=>buildMenuRow({...base,portionType:'multi',quarter:'100',half:'',full:'300'}),/quarter, half and full/);
 assert.throws(()=>buildMenuRow({...base,diet:'vegan',portionType:'single',price:'10'}),/veg/);
 assert.deepEqual(menuPrices({portionType:'multi',pricesJSON:'{"quarter":1,"half":2,"full":3}'}),{quarter:1,half:2,full:3});
 assert.equal(menuPrices({portionType:'single',price:5}),null);
});

test('checkout cash option: COD needs the toggle and ₹799, counter payment is always open',()=>{
 assert.deepEqual(cashOption('delivery',true,799),{value:'cod',enabled:true,title:'COD',hint:'Pay on delivery'});
 assert.equal(cashOption('delivery',true,798).enabled,false);
 assert.match(cashOption('delivery',true,500).hint,/799/);
 assert.equal(cashOption('delivery',false,5000).enabled,false);
 assert.deepEqual(cashOption('takeaway',false,50),{value:'cash',enabled:true,title:'Pay at counter',hint:'Cash or UPI on pickup'});
 assert.equal(cashOption('dine_in',true,10).value,'cash');
});

test('tracker shows step times and order-type specific copy',()=>{
 const times=stepTimes([{event_type:'order.created',created_at:'t0'},{event_type:'payment.updated',created_at:'tx'},{event_type:'order.confirmed',created_at:'t1'},{event_type:'order.preparing',created_at:'t2'}]);
 assert.deepEqual([...times],[['new','t0'],['confirmed','t1'],['preparing','t2']]);
 assert.equal(trackingCopy({order_status:'ready',order_type:'takeaway'})[0],'Ready for pickup');
 assert.equal(trackingCopy({order_status:'ready',order_type:'delivery'})[0],'Packed and ready');
 assert.equal(trackingCopy({order_status:'out_for_delivery',order_type:'delivery'})[0],'On the way');
 assert.equal(trackingCopy({order_status:'out_for_delivery',order_type:'delivery',driver:{display_name:'Ravi'}})[0],'On the way with Ravi');
 assert.equal(trackingCopy({order_status:'preparing',order_type:'delivery'})[0],'In the kitchen');
});

test('delivery ETA: 3 min per road km plus 5 from leaving, or from the driver live position',()=>{
 const outAt='2026-12-21T12:00:00Z',at=minutes=>Date.parse(outAt)+minutes*60000;
 assert.equal(deliveryEta({outAt,distanceM:4000,now:at(0)}),17);
 assert.equal(deliveryEta({outAt,distanceM:4000,now:at(10)}),7);
 assert.equal(deliveryEta({outAt,distanceM:4000,now:at(40)}),1,'never below a minute');
 assert.equal(deliveryEta({distanceM:4000}),null,'not on the way yet');
 assert.equal(deliveryEta({outAt,distanceM:null}),null);
 // Live: 2 km left in a straight line, x1.3 for roads, 3 min per km, +2 to hand over = 10 (rounded up).
 assert.equal(deliveryEta({outAt,distanceM:4000,driverMetres:2000,now:at(30)}),10);
 assert.equal(deliveryEta({driverMetres:0}),2);
});

test('rider location sharing: starts on demand, sends about every 15 s, stops when nothing is on the way',async()=>{
 const sent=[],intervals=[];let watcher=null,cleared=0;
 const geolocation={watchPosition:(ok,fail)=>{watcher={ok,fail};return 7;},clearWatch:id=>{assert.equal(id,7);cleared++;}};
 const timers={setInterval:fn=>{intervals.push(fn);return 1;},clearInterval:()=>{}};
 const sharer=createLocationSharer({api:async(action,data)=>{sent.push([action,data]);return {ok:true};},geolocation,timers});
 sharer.start();assert.equal(sharer.sharing(),false,'nothing on the way: no GPS');
 sharer.setOrders(['o1']);sharer.start();assert.equal(sharer.sharing(),true);
 watcher.ok({coords:{latitude:11.6111111,longitude:76.0811111,accuracy:9.6}});
 await new Promise(r=>setTimeout(r));
 assert.deepEqual(sent,[['driver_ping',{id:'o1',lat:11.611111,lng:76.081111,accuracy:10}]]);
 watcher.ok({coords:{latitude:11.62,longitude:76.09,accuracy:5}});
 assert.equal(sent.length,1,'not more than every 15 s');
 sharer.setOrders([]);assert.equal(sharer.sharing(),false);assert.equal(cleared,1);
 // Blocked location stops sharing and says why.
 sharer.setOrders(['o2']);sharer.start();watcher.fail({code:1});
 assert.equal(sharer.sharing(),false);assert.match(sharer.problem(),/blocked/);
 assert.equal(intervals.length,2);
});

test('a board that stopped updating says so, but not when offline or after a short blip',()=>{
 const now=1e9,ago=s=>now-s*1000;
 assert.equal(staleBoard({offline:false,checkedAt:ago(20),problem:'Refused',now}),null);
 assert.match(staleBoard({offline:false,checkedAt:ago(40),problem:'Refused',now}),/New orders may be missing here\. \(Refused\)/);
 assert.equal(staleBoard({offline:false,checkedAt:ago(60),now}),null,'no refusal yet: wait longer');
 assert.match(staleBoard({offline:false,checkedAt:ago(300),now}),/^Not updating for 5 minutes/);
 assert.equal(staleBoard({offline:true,checkedAt:ago(300),problem:'Refused',now}),null,'the offline bar covers it');
 assert.equal(staleBoard({offline:false,checkedAt:0,now}),null);
});

test('API refusals carry the HTTP status, so an ended login is recognised',async()=>{
 const api=createOmsApi({functions:{invoke:async()=>({error:{message:'non-2xx',context:{status:401,json:async()=>({error:'Your session expired. Sign in again.'})}}})}},true);
 await assert.rejects(api('list'),error=>error.status===401&&/session expired/.test(error.message));
});

test('signing out only affects the device it is pressed on',()=>{
 // supabase-js signs the account out on every device unless told otherwise.
 for(const file of ['admin.js','orders.js']) {
  const calls=readFileSync(new URL('../'+file,import.meta.url),'utf8').match(/auth\.signOut\([^)]*\)/g);
  assert.equal(calls.length,1);assert.match(calls[0],/scope:\s*'local'/);
 }
});
