import {test} from 'node:test';
import assert from 'node:assert/strict';
import {deliveryFee,destination,roadQuote} from '../supabase/functions/_shared/delivery.js';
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
