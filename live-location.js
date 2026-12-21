// Rider side of live order tracking. While the signed-in rider has a delivery on the way, their phone's
// position goes to the server about every 15 seconds, so the customer can see how far away they are.
// Sharing starts only from the rider's own tap (marking an order out for delivery, or "Share live
// location"), or by itself after a reload when the browser already allows location for this site.
// A web page can't track in the background: it pauses while the screen is off or the site is closed.

export function createLocationSharer({ api, onChange = () => {}, geolocation = globalThis.navigator?.geolocation, intervalMs = 15000, timers = globalThis } = {}) {
  let watchId = null, timer = null, latest = null, sentAt = 0, orderIds = [], problem = null;

  const changed = () => onChange({ sharing: watchId !== null, orders: orderIds.length, problem });

  async function send() {
    if (!latest || !orderIds.length) return;
    const fix = latest;
    sentAt = Date.now();
    // A refused or offline ping is simply skipped; the next one carries a newer position anyway.
    await Promise.all(orderIds.map(id => api('driver_ping', { id, lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy }).catch(() => null)));
  }

  function start() {
    if (watchId !== null || !orderIds.length) return;
    if (!geolocation) { problem = 'Location is not available on this phone.'; changed(); return; }
    problem = null;
    watchId = geolocation.watchPosition(position => {
      const first = !latest;
      latest = { lat: Number(position.coords.latitude.toFixed(6)), lng: Number(position.coords.longitude.toFixed(6)), accuracy: Math.round(position.coords.accuracy) };
      if (problem) { problem = null; changed(); }
      if (first || Date.now() - sentAt >= intervalMs) send();
    }, error => {
      problem = error.code === 1 ? 'Location is blocked for this site. Allow it in your browser settings so customers can see you coming.' : 'Can’t get your location right now. Still trying.';
      if (error.code === 1) stop(); else changed();
    }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
    // watchPosition only fires when the phone moves; this resends the last position while the rider waits.
    timer = timers.setInterval(() => { if (Date.now() - sentAt >= intervalMs) send(); }, intervalMs);
    changed();
  }

  function stop() {
    if (watchId !== null) geolocation?.clearWatch(watchId);
    if (timer !== null) timers.clearInterval(timer);
    watchId = null; timer = null; latest = null;
    changed();
  }

  // The rider's deliveries that are on the way right now. None left: sharing stops.
  function setOrders(ids) {
    const next = [...new Set(ids)].sort();
    const same = next.join() === orderIds.join();
    orderIds = next;
    if (!orderIds.length) { if (watchId !== null) stop(); else if (!same) changed(); return; }
    if (!same) changed();
  }

  return { start, stop, setOrders, sharing: () => watchId !== null, problem: () => problem };
}

// True when the browser already allows location for this site, so sharing can resume after a reload
// without asking again.
export async function locationAllowed() {
  try { return (await navigator.permissions?.query({ name: 'geolocation' }))?.state === 'granted'; }
  catch { return false; }
}
