import test from 'node:test';
import assert from 'node:assert/strict';
import { ordersMonthCSV, csvCell, monthRange, currentMonth, monthFileName, fetchMonthOrders, HEADER } from '../monthly-export.js';
import { numberTakeaways } from '../takeaway.js';

const order = (id, created_at, extra = {}) => ({
  id, created_at, daily_number: 1, order_type: 'delivery', customer_name: 'Asha', phone: '9999999999',
  items: [{ name: 'Chicken Biryani', quantity: 2, price: 200, portion: 'single' }], subtotal: 400, tax: 20, delivery_fee: 30, total: 450,
  payment_method: 'cod', payment_status: 'pending', order_status: 'completed', ...extra,
});

// Minimal CSV reader for checking output (handles quotes, doubled quotes and newlines in cells).
function parse(csv) {
  const rows = []; let row = [], cell = '', quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoted) { if (ch === '"' && csv[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch; }
    else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\r' && csv[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
    else cell += ch;
  }
  return rows;
}

test('month CSV starts with a BOM, uses CRLF and has the agreed columns', () => {
  const csv = ordersMonthCSV([order('a', '2026-12-05T06:30:00Z')]);
  assert.ok(csv.startsWith('\ufeffDate,Time,Order number,Order type,Takeaway number,Table,Customer name,Phone,Items,Item count,Subtotal,Tax/GST,Delivery fee,Discount,Total,Payment type,Payment status,Order status\r\n'));
  assert.ok(csv.endsWith('\r\n'));
  assert.equal(csv.replace(/\r\n/g, '').includes('\n'), false);
  const [, row] = parse(csv.slice(1));
  assert.equal(row.length, HEADER.length);
  assert.deepEqual(row, ['2026-12-05', '12:00', '#1', 'Delivery', '', '', 'Asha', '9999999999', '2 x Chicken Biryani', '2',
    '400.00', '20.00', '30.00', '', '450.00', 'Cash on delivery', 'Pending', 'Completed']);
});

test('cells are quoted and formula-looking text is neutralised', () => {
  assert.equal(csvCell('Biryani, large'), '"Biryani, large"');
  assert.equal(csvCell('He said "hi"'), '"He said ""hi"""');
  assert.equal(csvCell('line\nbreak'), '"line\nbreak"');
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('+91 99999'), "'+91 99999");
  assert.equal(csvCell('-cmd'), "'-cmd");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('-12.50'), '-12.50');
  assert.equal(csvCell(450), '450');
  assert.equal(csvCell(null), '');
  const rows = parse(ordersMonthCSV([order('a', '2026-12-05T06:30:00Z', { customer_name: '=cmd|"/c calc"!A1', phone: '+919999999999' })]).slice(1));
  assert.equal(rows[1][6], `'=cmd|"/c calc"!A1`);
  assert.equal(rows[1][7], "'+919999999999");
});

test('rows are in time order, India dates, portions shown, dine-in table, duplicates dropped', () => {
  const late = order('b', '2026-12-31T19:00:00Z', { order_type: 'dine_in', table_number: '4', daily_number: 7,
    items: [{ name: 'Mandhi', quantity: 1, portion: 'half' }, { name: 'Lime Juice', quantity: 3, portion: 'single' }], payment_method: 'cash', payment_status: 'paid' });
  const rows = parse(ordersMonthCSV([late, order('a', '2026-12-01T00:00:00Z'), late]).slice(1));
  assert.equal(rows.length, 4); // header, 2 orders, total
  assert.equal(rows[1][0], '2026-12-01');
  // 19:00 UTC on the 31st is 00:30 IST on 1 Jan: the India date is used.
  assert.deepEqual(rows[2].slice(0, 10), ['2027-01-01', '00:30', '#7', 'Dine-in', '', '4', 'Asha', '9999999999', '1 x Mandhi (half); 3 x Lime Juice', '4']);
  assert.equal(rows[2][15], 'Cash');
  assert.equal(rows[2][16], 'Paid');
});

test('takeaway numbers match the board: per India day, in order placed, cancelled included', () => {
  const orders = [
    order('t2', '2026-12-05T07:00:00Z', { order_type: 'takeaway', order_status: 'cancelled' }),
    order('t1', '2026-12-05T06:00:00Z', { order_type: 'takeaway' }),
    order('t3', '2026-12-05T08:00:00Z', { order_type: 'takeaway' }),
    order('d1', '2026-12-05T06:30:00Z'),
    order('t4', '2026-12-06T06:00:00Z', { order_type: 'takeaway' }),
  ];
  const rows = parse(ordersMonthCSV(orders).slice(1));
  assert.deepEqual(rows.slice(1, -1).map(row => row[4]), ['1', '', '2', '3', '1']);
  const board = numberTakeaways(orders, '2026-12-05', {}, { complete: true });
  assert.deepEqual(board, { t1: 1, t2: 2, t3: 3 });
});

test('TOTAL row sums money over real sales only', () => {
  const rows = parse(ordersMonthCSV([
    order('a', '2026-12-02T06:00:00Z'),
    order('b', '2026-12-03T06:00:00Z', { subtotal: 100.5, tax: 5.03, delivery_fee: null, total: 105.53 }),
    order('c', '2026-12-04T06:00:00Z', { order_status: 'cancelled' }),
    order('d', '2026-12-04T07:00:00Z', { order_status: 'awaiting_payment', payment_method: 'razorpay' }),
  ]).slice(1));
  const total = rows.at(-1);
  assert.equal(total[0], 'TOTAL');
  assert.equal(total[2], '2 orders');
  assert.match(total[6], /Excludes 2 cancelled\/unpaid/);
  assert.deepEqual(total.slice(9, 15), ['4', '500.50', '25.03', '30.00', '', '555.53']);
  assert.equal(rows[2][12], ''); // missing delivery fee stays blank, not 0
});

test('month range is India midnight to India midnight; file name and default month', () => {
  assert.deepEqual(monthRange('2026-12'), { start: '2026-11-30T18:30:00.000Z', end: '2026-12-31T18:30:00.000Z' });
  assert.deepEqual(monthRange('2026-02'), { start: '2026-01-31T18:30:00.000Z', end: '2026-02-28T18:30:00.000Z' });
  assert.throws(() => monthRange('2026-13'), /Choose a month/);
  assert.equal(monthFileName('2026-12'), 'newform-orders-2026-12.csv');
  assert.equal(currentMonth(new Date('2026-11-30T19:00:00Z')), '2026-12');
});

test('fetchMonthOrders pages through the staff list until it has every order', async () => {
  const all = Array.from({ length: 65 }, (_, i) => ({ id: `o${i}` }));
  const calls = [];
  const api = async (action, body) => { calls.push({ action, ...body }); return { orders: all.slice(body.page * 30, body.page * 30 + 30), count: all.length }; };
  const result = await fetchMonthOrders(api, '2026-12');
  assert.equal(result.orders.length, 65);
  assert.equal(result.complete, true);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], { action: 'list', mode: 'orders', start: '2026-11-30T18:30:00.000Z', end: '2026-12-31T18:30:00.000Z', page: 0 });
  const capped = await fetchMonthOrders(api, '2026-12', { maxPages: 1 });
  assert.equal(capped.complete, false);
});
