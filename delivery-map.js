// Delivery pin picker shared by checkout and the admin console. Leaflet (and the map tiles) load only
// when the picker first opens. The pin stays fixed in the middle; the customer moves the map under it,
// which is easier on a phone than dragging a marker.
import { RESTAURANT, straightMetres } from './supabase/functions/_shared/delivery.js';

const TILES = {
  street: { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', options: { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>' } },
  satellite: { url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', options: { maxZoom: 19, maxNativeZoom: 18, attribution: 'Imagery © <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>' } }
};
const HOME = { lat: RESTAURANT[1], lng: RESTAURANT[0] };

// Where a pin sits relative to the delivery range. Road distance is never shorter than the straight
// line, so a pin beyond maxKm in a straight line can't be delivered to; inside it the server decides.
export function pinStatus(pin, maxKm) {
  const metres = straightMetres(RESTAURANT, [pin.lng, pin.lat]);
  return { metres, outside: metres > maxKm * 1000 };
}

// Words for a pin we can't deliver to. distanceKm is the road distance when the server measured it,
// otherwise the straight line (then "at least", since the road is never shorter).
export function outOfRangeText(distanceKm, maxKm, byRoad = true) {
  const away = Number.isFinite(distanceKm) ? `${byRoad ? 'about' : 'at least'} ${distanceKm.toFixed(1)} km away${byRoad ? ' by road' : ''}` : 'outside our delivery area';
  return `Sorry, you are ${away}. We deliver within ${maxKm} km by road. You can still order Takeaway.`;
}

// Reads a "too far" error from the server ("… about 7.2 km away by road … within 6 km by road only.").
// Returns null for any other error.
export function rangeError(message) {
  const text = String(message || '');
  const limit = text.match(/within ([\d.]+) km by road/);
  if (!limit) return null;
  const away = text.match(/about ([\d.]+) km away/);
  return { maxKm: Number(limit[1]), distanceKm: away ? Number(away[1]) : null };
}

// One GPS reading, only ever after the customer (or rider) taps a button. Resolves {lat,lng,accuracy};
// rejects with a friendly message and .code ('blocked' | 'unavailable').
export function currentLocation() {
  return new Promise((resolve, reject) => {
    const fail = (code, message) => reject(Object.assign(new Error(message), { code }));
    if (!navigator.geolocation) return fail('unavailable', 'Location is not available on this device. Set your pin on the map instead.');
    navigator.geolocation.getCurrentPosition(
      position => resolve({ lat: Number(position.coords.latitude.toFixed(6)), lng: Number(position.coords.longitude.toFixed(6)), accuracy: position.coords.accuracy }),
      error => error.code === 1
        ? fail('blocked', 'Location is blocked for this site. Set your pin on the map instead.')
        : fail('unavailable', 'Couldn’t find your location. Set your pin on the map instead.'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  });
}

export const navigateUrl = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${Number(lat)},${Number(lng)}&travelmode=two-wheeler`;
export const pinUrl = (lat, lng) => `https://www.google.com/maps?q=${Number(lat)},${Number(lng)}`;

let leaflet = null;
async function loadLeaflet() {
  if (!leaflet) {
    const [module] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css'), import('./delivery-map.css')]);
    leaflet = module.default || module;
  }
  return leaflet;
}

function buildDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'pin-dialog';
  dialog.setAttribute('aria-label', 'Set delivery pin');
  dialog.innerHTML = `
    <div class="pin-head"><div><h3 data-pin-title>Set delivery pin</h3><p data-pin-hint>Move the map so the pin sits on your gate or building.</p></div>
      <button type="button" class="pin-close" data-pin-cancel aria-label="Close"><i class="fa-solid fa-xmark"></i></button></div>
    <div class="pin-map-wrap"><div class="pin-map" data-pin-map></div><div class="pin-marker" aria-hidden="true"><i class="fa-solid fa-location-pin"></i></div>
      <div class="pin-tools">
        <button type="button" class="pin-tool" data-pin-locate><i class="fa-solid fa-location-crosshairs"></i> My location</button>
        <button type="button" class="pin-tool" data-pin-layer><i class="fa-solid fa-satellite"></i> Satellite</button>
      </div></div>
    <div class="pin-foot"><p class="pin-status" data-pin-status role="status"></p>
      <button type="button" class="pin-confirm" data-pin-confirm><i class="fa-solid fa-check"></i> Confirm pin</button></div>`;
  document.body.append(dialog);
  return dialog;
}

let dialog = null, map = null, layers = null, active = 'street', range = null;

/**
 * Opens the picker. Resolves with {lat,lng} on confirm, or null if closed.
 * @param {{start?:{lat:number,lng:number}|null, maxKm?:number, title?:string, confirmLabel?:string, hint?:string|null}} options
 */
export async function pickDeliveryPin({ start = null, maxKm = 6, title = 'Set delivery pin', confirmLabel = 'Confirm pin', hint = null } = {}) {
  const L = await loadLeaflet();
  if (!dialog) dialog = buildDialog();
  const $ = name => dialog.querySelector(`[data-pin-${name}]`);
  $('title').textContent = title;
  $('confirm').lastChild.textContent = ` ${confirmLabel}`;
  dialog.showModal();
  if (!map) {
    map = L.map($('map'), { zoomControl: true, attributionControl: true, tap: false });
    layers = { street: L.tileLayer(TILES.street.url, TILES.street.options), satellite: L.tileLayer(TILES.satellite.url, TILES.satellite.options) };
    layers.street.addTo(map);
    L.circleMarker([HOME.lat, HOME.lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#1d1d1f', fillOpacity: 1 }).addTo(map).bindTooltip('NEWFORM');
  }
  if (range) range.remove();
  range = L.circle([HOME.lat, HOME.lng], { radius: maxKm * 1000, color: '#1f7a55', weight: 2, fill: false, dashArray: '6 6', interactive: false }).addTo(map);
  const view = () => map.setView(start ? [start.lat, start.lng] : [HOME.lat, HOME.lng], start ? 18 : 14, { animate: false });
  view();
  // The dialog only has its final size after layout; re-measure then so no tiles are left grey.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  map.invalidateSize({ animate: false });
  view();

  const hintText = hint, status = $('status'), confirm = $('confirm');
  hint = $('hint');
  hint.textContent = hintText || 'Move the map so the pin sits on your gate or building.';
  const update = () => {
    const centre = map.getCenter();
    const { metres, outside } = pinStatus({ lat: centre.lat, lng: centre.lng }, maxKm);
    confirm.disabled = outside;
    status.classList.toggle('is-outside', outside);
    status.textContent = outside ? `Outside our ${maxKm} km delivery area` : `${(metres / 1000).toFixed(1)} km from NEWFORM in a straight line · fee is by road`;
  };
  map.on('move', update);
  update();

  const setLayer = name => {
    layers[active].remove(); active = name; layers[active].addTo(map);
    $('layer').innerHTML = active === 'street' ? '<i class="fa-solid fa-satellite"></i> Satellite' : '<i class="fa-solid fa-map"></i> Street';
  };
  $('layer').onclick = () => setLayer(active === 'street' ? 'satellite' : 'street');
  $('locate').onclick = () => {
    const button = $('locate'); button.disabled = true; hint.textContent = 'Finding your location…';
    currentLocation().then(spot => {
      hint.textContent = 'Check the pin is on your gate. Move the map if not.';
      map.setView([spot.lat, spot.lng], 18);
    }, error => {
      hint.textContent = error.message.replace('Set your pin on the map instead.', 'Move the map by hand instead.');
    }).finally(() => { button.disabled = false; });
  };

  return new Promise(resolve => {
    const finish = value => {
      map.off('move', update);
      dialog.onclose = null; dialog.oncancel = null;
      if (dialog.open) dialog.close();
      resolve(value);
    };
    $('cancel').onclick = () => finish(null);
    dialog.oncancel = event => { event.preventDefault(); finish(null); };
    dialog.onclose = () => finish(null);
    confirm.onclick = () => {
      const centre = map.getCenter();
      finish({ lat: Number(centre.lat.toFixed(6)), lng: Number(centre.lng.toFixed(6)) });
    };
  });
}

// Customer tracking: a small map with the rider and the delivery pin, updated in place on each refresh.
// The map fits both points until the customer pans it themselves.
const liveMaps = new WeakMap();
export async function showLiveMap(element, { rider, home }) {
  const L = await loadLeaflet();
  let live = liveMaps.get(element);
  if (!live) {
    const map = L.map(element, { zoomControl: false, attributionControl: true, tap: false });
    L.tileLayer(TILES.street.url, TILES.street.options).addTo(map);
    const riderMarker = L.marker([rider.lat, rider.lng], { icon: L.divIcon({ className: '', html: '<span class="live-rider"><i class="fa-solid fa-motorcycle"></i></span>', iconSize: [34, 34], iconAnchor: [17, 17] }), keyboard: false, title: 'Your driver' }).addTo(map);
    const homeMarker = L.marker([home.lat, home.lng], { icon: L.divIcon({ className: '', html: '<span class="live-home"><i class="fa-solid fa-location-pin"></i></span>', iconSize: [24, 28], iconAnchor: [12, 28] }), keyboard: false, title: 'Delivery pin' }).addTo(map);
    live = { map, riderMarker, homeMarker, moved: false };
    map.on('dragstart', () => { live.moved = true; });
    liveMaps.set(element, live);
  }
  live.riderMarker.setLatLng([rider.lat, rider.lng]);
  live.homeMarker.setLatLng([home.lat, home.lng]);
  live.map.invalidateSize({ animate: false });
  if (!live.moved) live.map.fitBounds(L.latLngBounds([[rider.lat, rider.lng], [home.lat, home.lng]]), { padding: [36, 36], maxZoom: 17, animate: false });
}
