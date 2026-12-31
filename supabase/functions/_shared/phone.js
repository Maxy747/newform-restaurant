// Indian mobile numbers: 10 digits starting 6-9, with an optional +91, 91 or 0 in front. Returns the
// 10 digits, or null.
export function indianMobile(value) {
  const typed = String(value ?? '').trim();
  if (!/^\+?[0-9 ()-]+$/.test(typed)) return null;
  const digits = typed.replace(/\D/g, '');
  return /^(?:91|0)?([6-9]\d{9})$/.exec(digits)?.[1] ?? null;
}
// What a customer can order with: an Indian mobile, or a visitor's foreign number typed with its + country
// code. Used by the checkout and by the server when a customer places an order.
export function customerPhone(value) {
  const indian = indianMobile(value);
  if (indian) return indian;
  const typed = String(value ?? '').trim();
  if (!/^\+[0-9 ()-]+$/.test(typed)) return null;
  const digits = typed.replace(/\D/g, '');
  return /^(?!91|0)\d{8,15}$/.test(digits) ? '+' + digits : null;
}
export const PHONE_ERROR = 'Enter a 10-digit mobile number. Foreign numbers need + and the country code.';
