// Kitchen bill (KOT): printed when staff send an order to the kitchen, and carried back to the
// counter with the food. Same layout as the customer's bill, without any amounts.
import { escapeHTML as e, orderNumber } from './oms-policy.js';

const TYPE = { delivery: 'Delivery', takeaway: 'Takeaway', dine_in: 'Dine in' };
const when = value => new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const itemName = item => `${e(item.name)}${item.portion && item.portion !== 'single' ? ` <small>(${e(item.portion)})</small>` : ''}`;

export function kitchenBillHTML(order, printedAt = new Date()) {
  const items = order.items || [];
  const count = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const where = `${TYPE[order.order_type] || e(order.order_type)}${order.table_number ? ` · Table ${e(order.table_number)}` : ''}`;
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
