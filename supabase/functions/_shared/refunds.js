// Razorpay refund helpers shared by oms-api and razorpay-webhook. No Deno APIs, so Node tests can import them.

// A Razorpay payment's state, in the terms of payments.status. Partial refunds are reported as 'refunded' with
// amount_refunded below the amount; oms_apply_payment keeps those orders 'paid'.
export function providerPaymentStatus(payment) {
  if (payment?.status === 'refunded') return 'refunded';
  if (payment?.status === 'captured') return payment.amount_refunded > 0 ? 'refunded' : 'paid';
  if (payment?.status === 'failed') return 'failed';
  return null;
}

// Rupees typed in Admin → whole paise. Rejects fractions of a paisa instead of silently rounding them.
export function refundPaise(value) {
  const rupees = typeof value === 'string' ? Number(value.trim()) : value;
  if (typeof rupees !== 'number' || !Number.isFinite(rupees) || rupees <= 0 || rupees > 10000000) throw new Error('Enter the amount to refund');
  const paise = Math.round(rupees * 100);
  if (Math.abs(rupees * 100 - paise) > 1e-6) throw new Error('Refund amounts can have at most two decimals');
  return paise;
}

// A 4xx from Razorpay means it refused the request. Timeouts, 429 and 5xx are ambiguous: the refund may exist.
export const refundRejected = error => Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 && error.status !== 429;

export const refundStatus = refund => ['pending', 'processed', 'failed'].includes(refund?.status) ? refund.status : 'pending';

// Our refund row id is the Razorpay receipt, so this finds a refund an earlier, unconfirmed attempt created.
export const matchingRefund = (collection, receipt) => (collection?.items || []).find(refund => refund.receipt === receipt) || null;

// Refund steps against Razorpay. The callers pass `razorpay` and `rpc` from server.js (tests pass fakes).
export function refundSteps({ razorpay, rpc }) {
  const listed = paymentId => razorpay(`payments/${paymentId}/refunds?count=100`);
  const record = (row, refund) => rpc('oms_record_refund', { p_refund: row.id, p_rz_refund: refund.id, p_status: refundStatus(refund), p_failure: refund.status === 'failed' ? 'Razorpay reported the refund as failed' : null });
  // The row id is the Razorpay receipt: look for an earlier attempt's refund first, and a retry can't create a second one.
  async function settle(row, paymentId) {
    const earlier = matchingRefund(await listed(paymentId), row.id);
    if (earlier) { await record(row, earlier); return earlier; }
    try {
      const created = await razorpay(`payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amount: row.amount_paise, speed: 'normal', receipt: row.id, notes: { restaurant_order: row.order_id, reason: row.reason } }) });
      await record(row, created);
      return created;
    } catch (error) {
      if (!refundRejected(error)) throw new Error("Razorpay didn't confirm the refund. Press Refund again: retrying is safe and won't refund twice.");
      const raced = matchingRefund(await listed(paymentId), row.id); // a concurrent retry may have created it
      if (raced) { await record(row, raced); return raced; }
      const reason = error.description || 'no reason given';
      await rpc('oms_record_refund', { p_refund: row.id, p_rz_refund: null, p_status: 'failed', p_failure: reason });
      throw Object.assign(new Error('Razorpay refused the refund: ' + reason), { refused: true });
    }
  }
  // The webhook also does this; syncing now shows the refunded amount straight away. Never throws.
  async function sync(orderId, paymentId, refundId) {
    try {
      const p = await razorpay('payments/' + paymentId);
      const status = providerPaymentStatus(p);
      if (refundId && status === 'refunded') await rpc('oms_apply_payment', { p_event: 'refund:' + refundId, p_rz_order: p.order_id, p_payment: p.id, p_amount: p.amount, p_currency: p.currency, p_status: status, p_refunded: p.amount_refunded || 0 });
    } catch (error) { console.error('order.refund_sync_failed', { id: orderId, message: error instanceof Error ? error.message : 'Unknown error' }); }
  }
  // Refunds what is left of a cancelled order's online payment. Null when there is nothing to refund, otherwise
  // { amount_paise, status }: 'pending'/'processed' (Razorpay has it), 'failed' (refused) or 'requested' (not
  // confirmed yet; calling again finishes the same refund). Only throws if the database can't be reached.
  async function refundCancelled(orderId, actor = null) {
    const rows = await rpc('oms_auto_refund', { p_order: orderId, p_actor: actor });
    if (!rows?.length) return null;
    const seen = [];
    let last = null;
    for (const row of rows) {
      try {
        const refund = await settle(row, row.payment_id);
        seen.push(refundStatus(refund));
        if (refundStatus(refund) !== 'failed') last = refund.id;
      } catch (error) {
        seen.push(error.refused ? 'failed' : 'requested');
        console.error('order.auto_refund_unfinished', { id: orderId, refund: row.id, message: error instanceof Error ? error.message : 'Unknown error' });
      }
    }
    if (last) await sync(orderId, rows[0].payment_id, last);
    const status = ['requested', 'failed', 'pending', 'processed'].find(value => seen.includes(value));
    console.info('order.auto_refund', { id: orderId, status });
    return { amount_paise: rows.reduce((sum, row) => sum + Number(row.amount_paise), 0), status };
  }
  return { settle, sync, refundCancelled };
}
