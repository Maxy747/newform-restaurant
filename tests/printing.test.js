import test from 'node:test';
import assert from 'node:assert/strict';
import { billsFor, normalizePrinterSettings, readPrinterSettings, savePrinterSettings, receiptDocument, createPrinter, PRINTERS_KEY } from '../printers.js';
import { kitchenBillHTML, staffBillHTML } from '../kitchen-bill.js';
import { numberTakeaways, takeawayName, readTakeawayMemo, saveTakeawayMemo } from '../takeaway.js';
import { offlineBillHTML, offlineKitchenHTML, offlineReceiptHTML, ticketTotals } from '../counter-policy.js';

const memoryStorage = () => { const data = new Map(); return { getItem: k => data.has(k) ? data.get(k) : null, setItem: (k, v) => data.set(k, String(v)), data }; };
const order = extra => ({ id: 'o1', order_status: 'confirmed', order_type: 'takeaway', payment_method: 'cash', payment_status: 'pending', created_at: '2026-12-21T07:30:00Z', daily_number: 12,
  items: [{ name: 'Chicken Mandhi', portion: 'half', quantity: 2, price: 450 }, { name: 'Lime <Soda>', portion: 'single', quantity: 1, price: 60 }],
  subtotal: 960, tax: 48, delivery_fee: 0, total: 1008, ...extra });

test('dine in and takeaway print kitchen + staff bills, delivery only the kitchen bill', () => {
  assert.deepEqual(billsFor(order({ order_type: 'dine_in' })), ['kitchen', 'staff']);
  assert.deepEqual(billsFor(order({ order_type: 'takeaway' })), ['kitchen', 'staff']);
  assert.deepEqual(billsFor(order({ order_type: 'delivery' })), ['kitchen']);
});

test('takeaways are numbered 1, 2, 3 per India day in the order they were placed', () => {
  const day = '2026-12-21';
  const orders = [
    order({ id: 'c', created_at: '2026-12-21T10:00:00Z' }),
    order({ id: 'a', created_at: '2026-12-21T05:00:00Z', order_status: 'cancelled' }),
    order({ id: 'b', created_at: '2026-12-21T06:00:00Z' }),
    order({ id: 'dine', order_type: 'dine_in', created_at: '2026-12-21T05:30:00Z' }),
    order({ id: 'yesterday', created_at: '2026-12-20T18:00:00Z' }), // 11:30 pm IST on the 20th
    order({ id: 'b', created_at: '2026-12-21T06:00:00Z' }), // same order twice from two lists
  ];
  const numbers = numberTakeaways(orders, day, {}, { complete: true });
  assert.deepEqual(numbers, { a: 1, b: 2, c: 3 });
  assert.equal(takeawayName({ id: 'c' }, numbers), 'Takeaway 3');
  assert.equal(takeawayName({ id: 'x' }, numbers), 'Takeaway');
  // 18:45 UTC is 00:15 IST on the 22nd: a new day starts again at 1.
  assert.deepEqual(numberTakeaways([order({ id: 'n', created_at: '2026-12-21T18:45:00Z' })], '2026-12-22', {}, { complete: true }), { n: 1 });
});

test('a screen that only sees active orders keeps numbers it has shown and continues after them', () => {
  const day = '2026-12-21';
  const memo = { a: 1, b: 2 };
  // a was collected and left the kitchen screen; c is new.
  const next = numberTakeaways([order({ id: 'b', created_at: '2026-12-21T06:00:00Z' }), order({ id: 'c', created_at: '2026-12-21T10:00:00Z' })], day, memo);
  assert.equal(next.b, 2);
  assert.equal(next.c, 3);
  const storage = memoryStorage();
  saveTakeawayMemo(day, next, storage);
  assert.deepEqual(readTakeawayMemo(day, storage), next);
  assert.deepEqual(readTakeawayMemo('2026-12-22', storage), {});
});

test('bills show "Takeaway N"; the staff bill has prices and what to collect, the kitchen bill none', () => {
  const kitchen = kitchenBillHTML(order({ takeaway_number: 3 }), new Date('2026-12-21T07:31:00Z'));
  assert.match(kitchen, /Takeaway 3/);
  assert.doesNotMatch(kitchen, /₹/);
  const staff = staffBillHTML(order({ takeaway_number: 3, customer_name: 'Asha', phone: '98450 00000' }), new Date('2026-12-21T07:31:00Z'));
  assert.match(staff, /Staff bill/);
  assert.match(staff, /Takeaway 3/);
  assert.match(staff, /Order #12/);
  assert.match(staff, /2 × Chicken Mandhi <small>\(half\)<\/small><\/td><td>₹900\.00/);
  assert.match(staff, /Lime &lt;Soda&gt;/);
  assert.match(staff, /Total<\/th><th>₹1,008\.00/);
  assert.match(staff, /To collect ₹1,008\.00/);
  assert.match(staffBillHTML(order({ order_type: 'dine_in', table_number: '4', payment_status: 'paid' })), /Dine in · Table 4[\s\S]*Paid/);
  const advance = staffBillHTML(order({ advance_paid: 500, payment_method: 'upi' }));
  assert.match(advance, /Advance paid<\/td><td>₹500\.00[\s\S]*To collect ₹508\.00/);
  assert.match(staffBillHTML(order({ order_type: 'delivery', delivery_fee: 68, total: 1076 })), /Delivery<\/td><td>₹68\.00/);
});

test('printer choices are saved per device and cleaned up', () => {
  const storage = memoryStorage();
  assert.deepEqual(readPrinterSettings(storage), { kitchen: { name: '', paper: 80 }, staff: { name: '', paper: 80 }, cert: '', key: '' });
  savePrinterSettings({ kitchen: { name: 'Kitchen printer', paper: '58' }, staff: { name: 'Counter', paper: 100 }, cert: ' x ' }, storage);
  assert.deepEqual(readPrinterSettings(storage), { kitchen: { name: 'Kitchen printer', paper: 58 }, staff: { name: 'Counter', paper: 80 }, cert: 'x', key: '' });
  storage.setItem(PRINTERS_KEY, '{broken');
  assert.equal(readPrinterSettings(storage).kitchen.name, '');
  assert.deepEqual(normalizePrinterSettings({ kitchen: { name: 7 } }).kitchen, { name: '', paper: 80 });
  assert.match(receiptDocument('<div class="rcpt">x</div>'), /^<!DOCTYPE html>[\s\S]*\.rcpt[\s\S]*<body><div class="rcpt">x<\/div><\/body>/);
});

function fakeQz({ running = true } = {}) {
  const jobs = [];
  let active = false;
  return { jobs, qz: {
    websocket: { isActive: () => active, connect: async () => { if (!running) throw new Error('Unable to establish connection with QZ'); active = true; }, disconnect: async () => { active = false; } },
    security: { setCertificatePromise() {}, setSignaturePromise() {}, setSignatureAlgorithm() {} },
    printers: { find: async () => ['Kitchen printer', 'Counter'] },
    configs: { create: (name, options) => ({ name, options }) },
    print: async (config, data) => { jobs.push({ config, data }); },
  } };
}

test('bills go straight to the chosen printer through QZ Tray', async () => {
  const storage = memoryStorage();
  savePrinterSettings({ kitchen: { name: 'Kitchen printer' }, staff: { name: '' } }, storage);
  const { qz, jobs } = fakeQz();
  const printer = createPrinter({ storage, loadQz: async () => qz });
  assert.equal(await printer.printTo('staff', '<div>staff</div>'), false, 'no staff printer chosen: browser prints it');
  assert.equal(await printer.printTo('kitchen', '<div>kot</div>'), true);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].config.name, 'Kitchen printer');
  assert.equal(jobs[0].data[0].format, 'html');
  assert.match(jobs[0].data[0].data, /<div>kot<\/div>/);
  assert.deepEqual(await printer.list(), ['Kitchen printer', 'Counter']);
});

test('without QZ Tray running, printing falls back and says why', async () => {
  const storage = memoryStorage();
  savePrinterSettings({ kitchen: { name: 'Kitchen printer' } }, storage);
  const { qz } = fakeQz({ running: false });
  const printer = createPrinter({ storage, loadQz: async () => qz });
  assert.equal(await printer.printTo('kitchen', '<div>kot</div>'), false);
  assert.equal(printer.connected(), false);
  assert.equal(printer.lastError(), 'QZ Tray is not running on this computer.');
});

test('offline counter bill splits into a staff slip and a kitchen slip', () => {
  const lines = [{ name: 'Porotta', portion: 'single', quantity: 2, price: 20 }];
  const receipt = { provisional: 'OFF-3', soldAt: '2026-11-07T14:30:00Z', method: 'cash', type: 'takeaway', table: '', name: '', cashReceived: null, lines, totals: ticketTotals(lines) };
  assert.match(offlineBillHTML(receipt), /Bill OFF-3[\s\S]*₹40\.00/);
  assert.doesNotMatch(offlineKitchenHTML(receipt), /₹/);
  assert.match(offlineKitchenHTML(receipt), /KITCHEN · OFF-3/);
  assert.equal(offlineReceiptHTML(receipt).includes(offlineKitchenHTML(receipt)), true);
});
