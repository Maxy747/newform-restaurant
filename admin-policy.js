// Pure helpers for the admin console; kept DOM-free so they can be unit tested.

export const BOARD_COLUMNS = [
  { key: 'new', title: 'New', statuses: ['new', 'awaiting_payment'] },
  { key: 'preparing', title: 'Preparing', statuses: ['confirmed', 'preparing'] },
  { key: 'ready', title: 'Ready', statuses: ['ready'] },
  { key: 'out', title: 'Out for delivery', statuses: ['out_for_delivery'] },
];
export const FINISHED_STATUSES = ['completed', 'cancelled'];

// Oldest first inside each column so the longest-waiting order is on top.
export function groupOrders(orders) {
  const columns = Object.fromEntries(BOARD_COLUMNS.map(column => [column.key, []]));
  const finished = [];
  for (const order of orders) {
    const column = BOARD_COLUMNS.find(entry => entry.statuses.includes(order.order_status));
    if (column) columns[column.key].push(order);
    else finished.push(order);
  }
  const byAge = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at);
  Object.values(columns).forEach(list => list.sort(byAge));
  finished.sort((a, b) => Date.parse(b.updated_at || b.created_at) - Date.parse(a.updated_at || a.created_at));
  return { columns, finished };
}

// IDs of incoming orders not seen before. The first load only primes `seen`, so a refresh never replays alerts.
export function findNewOrders(seen, orders, primed) {
  const fresh = [];
  for (const order of orders) {
    if (seen.has(order.id)) continue;
    seen.add(order.id);
    if (primed && order.order_status === 'new') fresh.push(order);
  }
  return fresh;
}

// The warning shown when the board has stopped updating although the internet looks fine (the server
// refuses, or a request hangs), so staff never trust an old board. Short blips stay quiet.
// checkedAt = when the board last loaded (ms); problem = the last refusal's message, if any.
export function staleBoard({ offline, checkedAt, problem = null, now = Date.now() }) {
  if (offline || !checkedAt) return null;
  const age = now - checkedAt;
  if (age < (problem ? 30000 : 90000)) return null;
  return `Not updating for ${age < 120000 ? 'about a minute' : `${Math.floor(age / 60000)} minutes`}. New orders may be missing here.${problem ? ` (${problem})` : ''}`;
}

export function minutesSince(timestamp, now = Date.now()) {
  return Math.max(0, Math.floor((now - Date.parse(timestamp)) / 60000));
}

export function ageLabel(timestamp, now = Date.now()) {
  const minutes = minutesSince(timestamp, now);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} d`;
}

// Orders this screen last saw as active that their customer has cancelled since.
export function customerCancelled(before, after) {
  const active = new Set(before.filter(order => !FINISHED_STATUSES.includes(order.order_status)).map(order => order.id));
  return after.filter(order => order.order_status === 'cancelled' && order.cancelled_by_customer && active.has(order.id));
}

const price = value => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 && number <= 100000 ? Math.round(number * 100) / 100 : null;
};

// Validates the dish editor and returns a menu_items row (without id) or throws a readable error.
export function buildMenuRow(fields) {
  const name = String(fields.name || '').trim();
  if (!name || name.length > 100) throw new Error('Enter a dish name (up to 100 characters).');
  if (!fields.category) throw new Error('Choose a category.');
  if (!['veg', 'non-veg'].includes(fields.diet)) throw new Error('Choose veg or non-veg.');
  const row = {
    name,
    category: fields.category,
    diet: fields.diet,
    tag: String(fields.tag || '').trim().slice(0, 30) || null,
    description: String(fields.description || '').trim().slice(0, 500) || null,
    portionType: fields.portionType === 'multi' ? 'multi' : 'single',
    available: Boolean(fields.available),
  };
  if (row.portionType === 'single') {
    row.price = price(fields.price);
    if (row.price == null) throw new Error('Enter a price above ₹0.');
    row.pricesJSON = null;
  } else {
    const prices = { quarter: price(fields.quarter), half: price(fields.half), full: price(fields.full) };
    if (Object.values(prices).some(value => value == null)) throw new Error('Enter quarter, half and full prices above ₹0.');
    row.pricesJSON = prices;
    row.price = null;
  }
  return row;
}

export function menuPrices(item) {
  let prices = item.prices || item.pricesJSON;
  if (typeof prices === 'string') { try { prices = JSON.parse(prices); } catch { prices = null; } }
  return item.portionType === 'multi' && prices ? prices : null;
}

// Online payment refunds in paise, mirroring oms_request_refund: refunds made in the Razorpay Dashboard only show
// in refunded_paise, so the larger of that and our own non-failed refunds counts as already refunded.
export function refundSummary(payment, refunds = []) {
  if (!payment) return null;
  const paid = Number(payment.amount_paise) || 0;
  const ours = refunds.filter(refund => refund.status !== 'failed').reduce((sum, refund) => sum + Number(refund.amount_paise), 0);
  const refunded = Math.max(Number(payment.refunded_paise) || 0, ours);
  const remaining = payment.status === 'paid' ? Math.max(0, paid - refunded) : 0;
  return { paid, refunded, remaining, confirming: refunds.some(refund => refund.status === 'requested') };
}

// A queued step that the server refuses may simply have been done already (from another device,
// or by an earlier send whose reply was lost). Then the step needs no retry.
const STEP_ORDER = ['awaiting_payment', 'new', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed'];
export function alreadyReached(order, change) {
  if (!order) return false;
  if (change.cash && order.payment_status !== 'paid') return false;
  if (!change.status) return true;
  if (order.order_status === change.status) return true;
  if (change.status === 'cancelled' || order.order_status === 'cancelled') return false;
  const at = STEP_ORDER.indexOf(order.order_status), target = STEP_ORDER.indexOf(change.status);
  return at >= 0 && target >= 0 && at > target;
}

// Kitchen bill flow: confirming a new order sends it straight to the kitchen (Cooking) with a printed
// bill, and the food coming back with that bill marks it cooked (Ready). `next` = nextStatuses(...).
export function kitchenStep(order, next) {
  if (order.order_status === 'new' && next.includes('confirmed')) return { status: 'preparing', via: ['confirmed'], label: 'Confirm & send to kitchen', print: true };
  if (order.order_status === 'confirmed' && next.includes('preparing')) return { status: 'preparing', via: [], label: 'Send to kitchen', print: true };
  if (order.order_status === 'preparing' && next.includes('ready')) return { status: 'ready', via: [], label: 'Food arrived · mark cooked', check: true };
  return null;
}

// The order steps an outbox entry sends, in order: any steps it passes through, then its target.
export const entrySteps = entry => entry.status ? [...(entry.via || []), entry.status] : [];

// The console's own Light / Ivory / Dark choice. It used to live in the website's staff theme key
// (SHARED_THEME_KEY), so switching one switched the other; now the console keeps its own key.
// The first time a device opens the console after the split, the old shared choice is copied over
// once so staff keep what they had.
export const ADMIN_THEME_KEY = 'newform_admin_theme_v1';
export const SHARED_THEME_KEY = 'newform_theme_v1';
export const ADMIN_THEMES = ['light', 'ivory', 'dark'];

export function readAdminTheme(storage) {
  try {
    const own = storage?.getItem(ADMIN_THEME_KEY);
    if (ADMIN_THEMES.includes(own)) return own;
    const old = storage?.getItem(SHARED_THEME_KEY);
    if (!ADMIN_THEMES.includes(old)) return null;
    storage.setItem(ADMIN_THEME_KEY, old);
    return old;
  } catch { return null; }
}

export function saveAdminTheme(storage, theme) {
  try { storage?.setItem(ADMIN_THEME_KEY, theme); } catch { /* storage blocked */ }
}
