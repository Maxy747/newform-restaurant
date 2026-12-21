// Which printer each bill goes to, chosen per device in Settings → Printers, and silent printing
// through QZ Tray (free print helper, qz.io) running on the counter PC. Without QZ Tray, bills fall
// back to the browser's print dialog. See ORDER_MANAGEMENT.md → Printers.
export const PRINTERS_KEY = 'newform_printers_v1';
export const PRINTER_ROLES = { kitchen: 'Kitchen printer', staff: 'Staff (counter) printer' };
export const PAPER_WIDTHS = [80, 58];

// Dine in and takeaway: a kitchen bill and a staff bill. Delivery: the kitchen bill only.
export const billsFor = order => order?.order_type === 'delivery' ? ['kitchen'] : ['kitchen', 'staff'];

const clean = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
const slot = value => ({ name: clean(value?.name, 200), paper: PAPER_WIDTHS.includes(Number(value?.paper)) ? Number(value.paper) : 80 });

export function normalizePrinterSettings(value) {
  return { kitchen: slot(value?.kitchen), staff: slot(value?.staff), cert: clean(value?.cert, 20000).trim(), key: clean(value?.key, 20000).trim() };
}

export function readPrinterSettings(storage = globalThis.localStorage) {
  try { return normalizePrinterSettings(JSON.parse(storage.getItem(PRINTERS_KEY)) || {}); }
  catch { return normalizePrinterSettings({}); }
}

export function savePrinterSettings(settings, storage = globalThis.localStorage) {
  const next = normalizePrinterSettings(settings);
  storage.setItem(PRINTERS_KEY, JSON.stringify(next));
  return next;
}

// QZ renders a whole HTML page, so the receipt styles travel with it (same look as admin.css print).
const RECEIPT_CSS = `
  * { box-sizing: border-box; }
  body { margin: 0; color: #000; background: #fff; }
  .rcpt { width: 100%; font: 12px/1.35 Consolas, 'Courier New', monospace; }
  .rcpt h1 { font-size: 18px; text-align: center; margin: 0 0 2px; letter-spacing: .1em; }
  .rcpt h2 { font-size: 15px; margin: 0 0 4px; }
  .rcpt p { margin: 2px 0; }
  .rcpt-c { text-align: center; }
  .rcpt table { width: 100%; border-collapse: collapse; margin: 6px 0; }
  .rcpt td, .rcpt th { padding: 1px 0; text-align: left; vertical-align: top; }
  .rcpt td:last-child, .rcpt th:last-child { text-align: right; white-space: nowrap; }
  .rcpt-tot { border-top: 1px dashed #000; }
  .rcpt ul { list-style: none; padding: 0; margin: 4px 0; font-size: 14px; }
  .kot-no { font-size: 22px; font-weight: 700; text-align: center; margin: 6px 0 2px; }
  .kot-where { font-size: 14px; font-weight: 700; }
  .kot-lines { border-top: 1px dashed #000; border-bottom: 1px dashed #000; }
  .kot-lines th { border-bottom: 1px dashed #000; }
  .kot-lines td, .kot-lines th { font-size: 14px; padding: 2px 4px 2px 0; }
  .kot-lines td:first-child, .kot-lines th:first-child { width: 6mm; }`;

export const receiptDocument = body => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${RECEIPT_CSS}</style></head><body>${body}</body></html>`;

const pemBody = (pem, label) => {
  const match = String(pem).match(new RegExp(`-----BEGIN ${label}-----([\\s\\S]+?)-----END ${label}-----`));
  return match ? match[1].replace(/\s+/g, '') : null;
};

// QZ asks the page to sign each request. With the certificate QZ Tray trusts (Site Manager) and its
// private key saved on this device, QZ stops asking "Allow?" on every page load.
async function signer(keyPem) {
  const body = pemBody(keyPem, 'PRIVATE KEY');
  if (!body) throw new Error('The private key must be a PEM "BEGIN PRIVATE KEY" file (PKCS#8).');
  const der = Uint8Array.from(atob(body), ch => ch.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-512' }, false, ['sign']);
  return async text => {
    const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(text)));
    let binary = '';
    signature.forEach(byte => { binary += String.fromCharCode(byte); });
    return btoa(binary);
  };
}

export function createPrinter({ storage = globalThis.localStorage, loadQz = () => import('qz-tray').then(module => module.default || module) } = {}) {
  let qz = null, connecting = null, lastError = '';
  const settings = () => readPrinterSettings(storage);

  async function connect() {
    if (qz?.websocket.isActive()) return qz;
    if (connecting) return connecting;
    connecting = (async () => {
      try {
        qz = qz || await loadQz();
        const { cert, key } = settings();
        if (cert && key) {
          const sign = await signer(key);
          qz.security.setCertificatePromise(resolve => resolve(cert));
          qz.security.setSignatureAlgorithm('SHA512');
          qz.security.setSignaturePromise(text => (resolve, reject) => sign(text).then(resolve, reject));
        } else {
          // Unsigned: QZ Tray shows its own "Allow" prompt once per connection.
          qz.security.setCertificatePromise(resolve => resolve());
          qz.security.setSignaturePromise(() => resolve => resolve());
        }
        await qz.websocket.connect({ retries: 0, delay: 0 });
        lastError = '';
        return qz;
      } catch (error) {
        lastError = /unable to establish|closed|refused|failed/i.test(String(error?.message || error)) ? 'QZ Tray is not running on this computer.' : String(error?.message || error);
        throw new Error(lastError);
      } finally { connecting = null; }
    })();
    return connecting;
  }

  return {
    connected: () => Boolean(qz?.websocket.isActive()),
    lastError: () => lastError,
    connect,
    async disconnect() { if (qz?.websocket.isActive()) await qz.websocket.disconnect(); },
    async list() { const api = await connect(); return api.printers.find(); },
    // Sends one bill to the printer chosen for `role`. false = no printer chosen here or QZ Tray is
    // not reachable, so the caller prints through the browser instead.
    async printTo(role, html) {
      const chosen = settings()[role];
      if (!chosen?.name) return false;
      let api;
      try { api = await connect(); } catch { return false; }
      const config = api.configs.create(chosen.name, { units: 'mm', margins: { top: 0, right: 2, bottom: 0, left: 2 }, scaleContent: true, colorType: 'grayscale', jobName: `NEWFORM ${PRINTER_ROLES[role]}` });
      await api.print(config, [{ type: 'pixel', format: 'html', flavor: 'plain', data: receiptDocument(html), options: { pageWidth: chosen.paper - 8 } }]);
      return true;
    },
  };
}
