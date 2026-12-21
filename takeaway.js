// Takeaway orders are called "Takeaway 1", "Takeaway 2"… each India day, in the order they were placed.
// Nothing is stored on the server: the number is the order's place among that day's takeaway orders
// (cancelled ones included, so a cancellation never renumbers the rest).
export const TAKEAWAY_KEY = 'newform_takeaway_numbers_v1';

export const istDay = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(value));

// orders: any mix of orders. complete=true means `orders` holds every takeaway order of `day`
// (the exact count from the server); otherwise numbers already shown on this device never change
// and new ones continue from the highest one seen.
export function numberTakeaways(orders, day, memo = {}, { complete = false } = {}) {
  const next = complete ? {} : { ...memo };
  const todays = [...new Map(orders.filter(order => order?.order_type === 'takeaway' && order.created_at && istDay(order.created_at) === day)
    .map(order => [order.id, order])).values()]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)));
  let last = 0;
  todays.forEach((order, index) => {
    const n = complete ? index + 1 : next[order.id] ?? Math.max(index + 1, last + 1);
    next[order.id] = n;
    last = Math.max(last, n);
  });
  return next;
}

// "Takeaway 3", or plain "Takeaway" while the number isn't known yet.
export const takeawayName = (order, numbers = {}) => numbers[order?.id] ? `Takeaway ${numbers[order.id]}` : 'Takeaway';

export function readTakeawayMemo(day, storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage.getItem(TAKEAWAY_KEY));
    return saved?.day === day && saved.numbers && typeof saved.numbers === 'object' ? saved.numbers : {};
  } catch { return {}; }
}

export function saveTakeawayMemo(day, numbers, storage = globalThis.localStorage) {
  try { storage.setItem(TAKEAWAY_KEY, JSON.stringify({ day, numbers })); } catch { /* storage blocked */ }
}
