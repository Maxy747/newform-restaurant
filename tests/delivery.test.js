import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deliveryFee,destination,roadQuote} from '../supabase/functions/_shared/delivery.js';
import {readFileSync} from 'node:fs';
test('Delivery is Rs20 per road km (exact distance, rounded up to a rupee) within 6km',()=>{
 assert.equal(deliveryFee(0),0);assert.equal(deliveryFee(1),1);
 assert.equal(deliveryFee(1000),20);assert.equal(deliveryFee(3400),68);
 assert.equal(deliveryFee(3401),69);assert.equal(deliveryFee(5000),100);assert.equal(deliveryFee(6000),120);
 assert.throws(()=>deliveryFee(6001),/6 km/);
 assert.throws(()=>deliveryFee(NaN));assert.throws(()=>deliveryFee(-1));
 assert.deepEqual(destination({lat:11,lng:76}),[76,11]);
 assert.throws(()=>destination({lat:'11',lng:76}));assert.throws(()=>destination({lat:100,lng:76}));
});
test('Delivery range and price per km come from the admin settings',()=>{
 assert.equal(deliveryFee(3400,{maxKm:8,perKm:25}),85);
 assert.equal(deliveryFee(7500,{maxKm:8,perKm:25}),188); // 187.5 rounds up
 assert.equal(deliveryFee(2000,{maxKm:8,perKm:0}),0);
 assert.throws(()=>deliveryFee(8001,{maxKm:8,perKm:25}),/within 8 km/);
 assert.equal(deliveryFee(5500,{maxKm:5.5,perKm:12.5}),69); // 68.75
});
test('Routing cannot silently fall back to free delivery when missing configuration',async()=>{
 await assert.rejects(roadQuote({lat:11,lng:76},''),/not configured/);
});

test('pin picker: straight-line distance, range check and rider links',async()=>{
 const {straightMetres,RESTAURANT}=await import('../supabase/functions/_shared/delivery.js');
 const {pinStatus,navigateUrl,pinUrl}=await import('../delivery-map.js');
 assert.equal(straightMetres(RESTAURANT,RESTAURANT),0);
 // 0.01 degree of latitude is about 1.11 km.
 assert.ok(Math.abs(straightMetres([76,11],[76,11.01])-1112)<5);
 const near=pinStatus({lat:RESTAURANT[1]+0.01,lng:RESTAURANT[0]},6);
 assert.equal(near.outside,false);assert.ok(near.metres>1000&&near.metres<1200);
 assert.equal(pinStatus({lat:RESTAURANT[1]+0.06,lng:RESTAURANT[0]},6).outside,true); // ~6.7 km
 assert.equal(pinStatus({lat:RESTAURANT[1]+0.06,lng:RESTAURANT[0]},8).outside,false);
 assert.equal(navigateUrl(11.61,76.08),'https://www.google.com/maps/dir/?api=1&destination=11.61,76.08&travelmode=two-wheeler');
 assert.equal(pinUrl('11.61','76.08'),'https://www.google.com/maps?q=11.61,76.08');
});

test('address search is gone: the map pin is the only way to set a delivery location',async()=>{
 const shared=await import('../supabase/functions/_shared/delivery.js');
 assert.equal(shared.addressLocation,undefined);assert.equal(shared.rankMatches,undefined);
});

test('too far: the server says how far by road, and checkout turns that into a clear message',async()=>{
 const {outOfRangeText,rangeError}=await import('../delivery-map.js');
 let message='';
 try{deliveryFee(7240);}catch(error){message=error.message;}
 assert.match(message,/about 7\.2 km away by road/);
 assert.deepEqual(rangeError(message),{maxKm:6,distanceKm:7.2});
 // Servers not yet redeployed send the old wording: still recognised, distance unknown.
 assert.deepEqual(rangeError('Delivery is available within 6 km by road only.'),{maxKm:6,distanceKm:null});
 assert.equal(rangeError('Cannot find a road route to that pin.'),null);
 assert.equal(outOfRangeText(7.2,6),'Sorry, you are about 7.2 km away by road. We deliver within 6 km by road. You can still order Takeaway.');
 assert.equal(outOfRangeText(6.74,6,false),'Sorry, you are at least 6.7 km away. We deliver within 6 km by road. You can still order Takeaway.');
 assert.equal(outOfRangeText(null,8),'Sorry, you are outside our delivery area. We deliver within 8 km by road. You can still order Takeaway.');
});

test('checkout shows the out-of-range box with a switch to takeaway, and Place order cannot use an older pin',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const orders=readFileSync(new URL('../orders.js',import.meta.url),'utf8');
 assert.match(html,/id="useMyLocation"/);assert.match(html,/id="deliveryOutOfRange"[^>]*hidden/);assert.match(html,/id="switchToTakeaway"/);
 assert.match(orders,/\$\('switchToTakeaway'\)\.onclick=\(\)=>\{\$\('orderType'\)\.value='takeaway'/);
 // A pin past the range by air is refused before any road lookup; a too-far pin replaces the saved one.
 assert.match(orders,/if\(straight\.outside\)throw tooFar\(/);
 assert.match(orders,/outOfRange=\{text\};deliveryQuote=null;deliveryPin=pin;/);
});

test('road quote never counts less than the straight line, so a far pin cannot sneak in by snapping to a road',async()=>{
 const {RESTAURANT,straightMetres}=await import('../supabase/functions/_shared/delivery.js');
 const original=globalThis.fetch;
 const routeOf=metres=>{globalThis.fetch=async()=>({ok:true,json:async()=>({routes:[{summary:{distance:metres}}]})});};
 try {
  // ~6.7 km away in a straight line, but the router snapped the pin to a road and says 5.5 km.
  const far={lat:RESTAURANT[1]+0.06,lng:RESTAURANT[0]};
  routeOf(5500);
  await assert.rejects(roadQuote(far,'key'),/about 6\.7 km away by road.*within 6 km/);
  // Inside the range: the longer of road and straight line is charged.
  const near={lat:RESTAURANT[1]+0.02,lng:RESTAURANT[0]};
  const straight=straightMetres(RESTAURANT,[near.lng,near.lat]);
  routeOf(1000);
  assert.equal((await roadQuote(near,'key')).distance_m,straight);
  routeOf(3400);
  assert.deepEqual(await roadQuote(near,'key'),{distance_m:3400,fee:68,latitude:near.lat,longitude:near.lng});
  routeOf(undefined);
  await assert.rejects(roadQuote(near,'key'),/Cannot find a road route/);
 } finally {globalThis.fetch=original;}
});

test('"Use my current location" lets the customer place the pin when GPS error could decide in or out',()=>{
 const orders=readFileSync(new URL('../orders.js',import.meta.url),'utf8');
 const handler=orders.split('async function useMyLocation(){')[1].split('\n function init')[0];
 assert.match(handler,/clearlyOutside=metres-fuzz>deliveryKm\(\)\*1000/);
 assert.match(handler,/if\(\(fuzz>100\|\|outside\)&&!clearlyOutside\)\{/);
});
