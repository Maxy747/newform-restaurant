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

test('Location is read only from a tap: "My location" in the picker or "Use my current location" on checkout',()=>{
 const source=read('delivery-map.js').replace(/\r\n/g,'\n');
 // The one GPS call lives in currentLocation(), which only the "My location" handler runs.
 assert.equal((source.match(/getCurrentPosition\(/g)||[]).length,1);
 assert.doesNotMatch(source,/watchPosition\(/);
 const [before,after]=source.split('export function currentLocation()');
 assert.match(after.split('\n}')[0],/getCurrentPosition\(/);
 assert.equal(((before+after.split('\n}').slice(1).join('\n}')).match(/currentLocation\(\)/g)||[]).length,1);
 const handler=source.split("$('locate').onclick = () => {")[1].split('\n  };')[0];
 assert.match(handler,/currentLocation\(\)/);
 // On checkout only the "Use my current location" button's handler asks.
 const orders=read('orders.js').replace(/\r\n/g,'\n');
 assert.equal((orders.match(/currentLocation\(\)/g)||[]).length,1);
 assert.match(orders.split('async function useMyLocation(){')[1].split('\n }')[0],/currentLocation\(\)/);
 assert.match(orders,/\$\('useMyLocation'\)\.onclick=run\(useMyLocation\)/);
});

test('Leaflet loads only when the picker opens',()=>{
 assert.match(read('orders.js'),/const pinPicker=\(\)=>import\('\.\/delivery-map\.js'\)/);
 const picker=read('delivery-map.js');
 assert.doesNotMatch(picker,/^import .*leaflet/m);
 assert.match(picker,/import\('leaflet'\)/);
});
