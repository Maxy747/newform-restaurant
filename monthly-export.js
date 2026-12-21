// "Download month": one CSV row per order placed in a calendar month (India time), for the owner's
// own records and the accountant. Built only from what the staff order list already returns.
import { statusLabel as label, orderNumber } from './oms-policy.js';
import { numberTakeaways, istDay } from './takeaway.js';

const PAYMENT_TYPES = { cod: 'Cash on delivery', cash: 'Cash', upi: 'UPI', whatsapp: 'Arranged with restaurant', razorpay: 'Online (Razorpay)' };
const ORDER_TYPES = { delivery: 'Delivery', takeaway: 'Takeaway', dine_in: 'Dine-in' };
// Orders that never became a sale: left out of the TOTAL row (they are still listed).
const NOT_SALES = ['cancelled', 'awaiting_payment'];

export const HEADER = ['Date', 'Time', 'Order number', 'Order type', 'Takeaway number', 'Table', 'Customer name', 'Phone', 'Items', 'Item count',
  'Subtotal', 'Tax/GST', 'Delivery fee', 'Discount', 'Total', 'Payment type', 'Payment status', 'Order status'];

// 'YYYY-MM' -> the month's first and last instants as ISO strings (end exclusive), in India time.
export function monthRange(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw new Error('Choose a month.');
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { start: new Date(`${month}-01T00:00:00+05:30`).toISOString(), end: new Date(`${next}-01T00:00:00+05:30`).toISOString() };
}

export const currentMonth = (now = new Date()) => istDay(now).slice(0, 7);
export const monthFileName = month => `newform-orders-${month}.csv`;

// Text cells a spreadsheet would run as a formula get an apostrophe; plain numbers are left alone.
export function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text)) text = "'" + text;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const amount = value => value == null || value === '' ? '' : (Number(value) || 0).toFixed(2);
const timeIST = value => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(value));
const itemText = item => `${Number(item.quantity) || 0} x ${item.name || 'Item'}${item.portion && item.portion !== 'single' ? ` (${item.portion})` : ''}`;

// Same "Takeaway N" numbers the board and the bills show: each India day's takeaway orders in the
// order they were placed, cancelled ones included. `orders` must hold the whole days it covers.
export function monthTakeawayNumbers(orders) {
  const days = [...new Set(orders.filter(o => o?.order_type === 'takeaway' && o.created_at).map(o => istDay(o.created_at)))];
  return Object.assign({}, ...days.map(day => numberTakeaways(orders, day, {}, { complete: true })));
}

export function ordersMonthCSV(orders) {
  const list = [...new Map(orders.filter(o => o?.id && o.created_at).map(o => [o.id, o])).values()]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)));
  const takeaways = monthTakeawayNumbers(list);
  const rows = list.map(o => {
    const items = Array.isArray(o.items) ? o.items : [];
    return [istDay(o.created_at), timeIST(o.created_at), orderNumber(o), ORDER_TYPES[o.order_type] || label(o.order_type),
      o.order_type === 'takeaway' ? takeaways[o.id] ?? '' : '', o.order_type === 'dine_in' ? o.table_number ?? '' : '',
      o.customer_name, o.phone, items.map(itemText).join('; '), items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
      amount(o.subtotal), amount(o.tax), amount(o.delivery_fee), amount(o.discount), amount(o.total),
      PAYMENT_TYPES[o.payment_method] || o.payment_method, label(o.payment_status), label(o.order_status)];
  });
  const sales = list.filter(o => !NOT_SALES.includes(o.order_status));
  const sum = key => sales.reduce((total, o) => total + (Number(o[key]) || 0), 0).toFixed(2);
  const left = list.length - sales.length;
  const total = ['TOTAL', '', `${sales.length} orders`, '', '', '', left ? `Excludes ${left} cancelled/unpaid online order${left === 1 ? '' : 's'}` : '', '', '',
    sales.reduce((n, o) => n + (Array.isArray(o.items) ? o.items : []).reduce((s, item) => s + (Number(item.quantity) || 0), 0), 0),
    sum('subtotal'), sum('tax'), sum('delivery_fee'), sales.some(o => o.discount != null) ? sum('discount') : '', sum('total'), '', '', ''];
  // Byte-order mark so Excel reads the file as UTF-8 (customer names aren't always ASCII).
  return '\ufeff' + [HEADER, ...rows, total].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

// Pages through the staff order list (30 per page) for the whole month. Orders arriving while it
// runs shift the pages, which only repeats rows; duplicates are dropped by ordersMonthCSV.
export async function fetchMonthOrders(api, month, { maxPages = 500 } = {}) {
  const { start, end } = monthRange(month), all = [];
  let count = 0;
  for (let page = 0; page < maxPages; page++) {
    const result = await api('list', { mode: 'orders', start, end, page });
    count = result.count ?? 0;
    all.push(...result.orders);
    if (!result.orders.length || all.length >= count) break;
  }
  return { orders: all, count, complete: all.length >= count };
}
