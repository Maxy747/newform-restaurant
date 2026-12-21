export const RESTAURANT = [76.0828979, 11.6137653];
// Pricing comes from the admin settings (checkout_settings.delivery_max_km / delivery_fee_per_km);
// the defaults are the launch policy, 6 km at Rs20 per km.
export const DEFAULT_PRICING = {maxKm: 6, perKm: 20};
export function deliveryFee(metres, {maxKm = DEFAULT_PRICING.maxKm, perKm = DEFAULT_PRICING.perKm} = {}) {
 if (!Number.isFinite(metres) || metres < 0) throw new Error('Invalid route distance');
 // The checkout reads "about X km away" and "within N km by road" out of this message (delivery-map.js rangeError).
 if (metres > maxKm * 1000) throw new Error(`This pin is about ${(metres/1000).toFixed(1)} km away by road. Delivery is available within ${maxKm} km by road only.`);
 // Price per road km on the exact distance, rounded up to the next rupee (Rs20/km: 3.4 km -> Rs68).
 return Math.ceil(metres * perKm / 1000);
}
export function destination(value) {
 const {lat,lng} = value || {};
 if (!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180) throw new Error('Choose a valid delivery location.');
 return [lng,lat];
}
export async function roadQuote(location, key, pricing = DEFAULT_PRICING) {
 if (!key) throw new Error('Delivery routing is not configured. Please contact the restaurant.');
 const point=destination(location);
 const response=await fetch('https://api.heigit.org/openrouteservice/v2/directions/driving-car',{
  method:'POST',headers:{Authorization:key,'Content-Type':'application/json'},
  // The customer's pin may sit inside a compound or field; let it snap to a road up to 1 km away.
  body:JSON.stringify({coordinates:[RESTAURANT,point],radiuses:[350,1000]}),signal:AbortSignal.timeout(15000)
 });
 if(!response.ok) throw new Error('Cannot find a road route to that pin. Move the pin onto or next to a road and try again.');
 const data=await response.json();const route=data.routes?.[0]?.summary?.distance;
 if(!Number.isFinite(route)) throw new Error('Cannot find a road route to that pin. Move the pin onto or next to a road and try again.');
 // The route starts from the nearest road, which can be up to 1 km from the pin. No road trip is shorter than
 // the straight line, so never charge or allow less than that: a pin just past the range can't sneak in by
 // snapping to a closer road.
 const metres=Math.max(route,straightMetres(RESTAURANT,point));
 return {distance_m:metres,fee:deliveryFee(metres,pricing),latitude:point[1],longitude:point[0]};
}

// Straight-line distance in metres (used by the map picker to warn early; the fee is always by road).
export function straightMetres([lng1,lat1],[lng2,lat2]){
 const rad=Math.PI/180,dLat=(lat2-lat1)*rad,dLng=(lng2-lng1)*rad;
 const a=Math.sin(dLat/2)**2+Math.cos(lat1*rad)*Math.cos(lat2*rad)*Math.sin(dLng/2)**2;
 return 2*6371000*Math.asin(Math.sqrt(a));
}
