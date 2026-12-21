// Bills printed when staff send an order to the kitchen.
// Kitchen bill (KOT): carried back to the counter with the food. Same layout as the customer's bill,
// without any amounts. Staff bill: the same order with prices and what is still to collect, for the
// counter. Takeaway orders carry their "Takeaway N" (order.takeaway_number, see takeaway.js).
import { escapeHTML as e, orderNumber } from './oms-policy.js';

const TYPE = { delivery: 'Delivery', takeaway: 'Takeaway', dine_in: 'Dine in' };
const when = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const rs = value => `₹${(Number(value) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PAYMENT = { cod: 'Cash on delivery', cash: 'Cash', upi: 'UPI', whatsapp: 'Arranged with restaurant', razorpay: 'Online' };

export function billWhere(order) {
  if (order.order_type === 'takeaway' && order.takeaway_number) return `Takeaway ${e(order.takeaway_number)}`;
  return `${TYPE[order.order_type] || e(order.order_type)}${order.table_number ? ` · Table ${e(order.table_number)}` : ''}`;
}
const itemName = item => `${e(item.name)}${item.portion && item.portion !== 'single' ? ` <small>(${e(item.portion)})</small>` : ''}`;

export function kitchenBillHTML(order, printedAt = new Date()) {
  const items = order.items || [];
  const count = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const where = billWhere(order);
  return `<div class="rcpt kot">
    <h1>NEWFORM</h1>
    <p class="rcpt-c">Kitchen bill</p>
    <p class="kot-no">Order ${e(orderNumber(order))}</p>
    <p class="rcpt-c kot-where">${where}</p>
    ${order.customer_name ? `<p>${e(order.customer_name)}</p>` : ''}
    <p class="rcpt-row"><span>Placed ${e(when(order.created_at))}</span></p>
    <table class="kot-lines"><thead><tr><th>#</th><th>Item</th><th>Qty</th></tr></thead>
      <tbody>${items.map((item, index) => `<tr><td>${index + 1}</td><td>${itemName(item)}</td><td>${e(item.quantity)}</td></tr>`).join('')}</tbody></table>
    <p><b>${items.length} item${items.length === 1 ? '' : 's'} · ${count} qty</b></p>
    <p>Printed ${e(when(printedAt))}</p>
    <p class="rcpt-c">Bring this bill back with the food.</p>
  </div>`;
}

export function staffBillHTML(order, printedAt = new Date()) {
  const items = order.items || [];
  const paid = order.payment_status === 'paid';
  const advance = Number(order.advance_paid) || 0;
  const due = paid ? 0 : Math.max(0, (Number(order.total) || 0) - advance);
  const fee = Number(order.delivery_fee) || 0;
  return `<div class="rcpt staff-bill">
    <h1>NEWFORM</h1>
    <p class="rcpt-c">Staff bill</p>
    <p class="kot-no">Order ${e(orderNumber(order))}</p>
    <p class="rcpt-c kot-where">${billWhere(order)}</p>
    ${order.customer_name ? `<p>${e(order.customer_name)}${order.phone ? ` · ${e(order.phone)}` : ''}</p>` : ''}
    <p class="rcpt-row"><span>Placed ${e(when(order.created_at))}</span></p>
    <table>${items.map(item => `<tr><td>${e(item.quantity)} × ${itemName(item)}</td><td>${rs((Number(item.price) || 0) * (Number(item.quantity) || 0))}</td></tr>`).join('')}</table>
    <table class="rcpt-tot"><tr><td>Subtotal</td><td>${rs(order.subtotal)}</td></tr><tr><td>GST 5%</td><td>${rs(order.tax)}</td></tr>${fee ? `<tr><td>Delivery</td><td>${rs(fee)}</td></tr>` : ''}<tr><th>Total</th><th>${rs(order.total)}</th></tr>
    ${advance && !paid ? `<tr><td>Advance paid</td><td>${rs(advance)}</td></tr>` : ''}
    <tr><td>${e(PAYMENT[order.payment_method] || order.payment_method || '')}</td><td>${paid ? 'Paid' : `To collect ${rs(due)}`}</td></tr></table>
    <p>Printed ${e(when(printedAt))}</p>
  </div>`;
}
