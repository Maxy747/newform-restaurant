import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL(`../${file}`,import.meta.url),'utf8');

test('Checkout never asks for location by itself',()=>{
 const source=read('orders.js');
 // Location is only ever read inside the map picker, never by checkout code.
 assert.doesNotMatch(source,/getCurrentPosition\(|watchPosition\(/);
 const checkout=source.split('async function placeOrder()')[1].split('function closeTracking')[0];
 // One tap: re-price a saved pin, or open the map when there is none, then send the quote id.
 assert.match(checkout,/if\(deliveryPin\)await quotePin\(deliveryPin\)/);
 assert.match(checkout,/else if\(!await choosePin\(\)\)throw/);
 assert.match(checkout,/payload.customer.quote_id=deliveryQuote.id/);
 assert.match(source,/\$\('setDeliveryPin'\)\.onclick=run\(choosePin\)/);
});

test('The map picker asks for location only when "My location" is tapped',()=>{
 const source=read('delivery-map.js');
 assert.equal((source.match(/getCurrentPosition\(/g)||[]).length,1);
 const handler=source.split("$('locate').onclick = () => {")[1].split('\n  };')[0];
 assert.match(handler,/getCurrentPosition\(/);
});

test('Leaflet loads only when the picker opens',()=>{
 assert.match(read('orders.js'),/const pinPicker=\(\)=>import\('\.\/delivery-map\.js'\)/);
 const picker=read('delivery-map.js');
 assert.doesNotMatch(picker,/^import .*leaflet/m);
 assert.match(picker,/import\('leaflet'\)/);
});
