// Indian mobile numbers: 10 digits starting 6-9, with an optional +91, 91 or 0 in front. Returns the
// 10 digits, or null. Used by the checkout and by the server when a customer places an order.
export function indianMobile(value) {
  const typed = String(value ?? '').trim();
  if (!/^\+?[0-9 ()-]+$/.test(typed)) return null;
  const digits = typed.replace(/\D/g, '');
  return /^(?:91|0)?([6-9]\d{9})$/.exec(digits)?.[1] ?? null;
}
export const PHONE_ERROR = 'Enter a 10-digit Indian mobile number.';
