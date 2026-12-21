// Admin → Settings → Printers: which printer gets the kitchen bill and which the staff bill, saved on
// this device only (localStorage). Printing itself lives in printers.js.
import { escapeHTML as e } from './oms-policy.js';
import { PRINTER_ROLES, readPrinterSettings, savePrinterSettings } from './printers.js';

export function createPrinterSettings({ printer, toast, run, testPrint }) {
  const $ = id => document.getElementById(id);
  let found = [];

  function render() {
    const saved = readPrinterSettings();
    const connected = printer.connected();
    $('qzStatus').textContent = connected ? 'QZ Tray connected' : 'Print helper not connected';
    $('qzStatus').classList.toggle('adm-chip-ok', connected);
    $('qzHelp').hidden = connected;
    $('qzError').textContent = connected ? '' : printer.lastError();
    for (const role of Object.keys(PRINTER_ROLES)) {
      const select = $(`printer-${role}`);
      const names = [...new Set([...found, saved[role].name].filter(Boolean))];
      select.innerHTML = `<option value="">Not set (print window)</option>${names.map(name => `<option value="${e(name)}"${name === saved[role].name ? ' selected' : ''}>${e(name)}${found.length && !found.includes(name) ? ' (not found)' : ''}</option>`).join('')}`;
      $(`paper-${role}`).value = String(saved[role].paper);
    }
    $('qzCert').value = saved.cert;
    $('qzKey').value = saved.key;
  }

  async function connectAndList() {
    try { found = await printer.list(); } catch { found = []; }
    render();
  }

  async function open() {
    render();
    // Only reach for QZ Tray once someone has chosen to use it on this device, or asks to.
    const saved = readPrinterSettings();
    if (saved.kitchen.name || saved.staff.name || printer.connected()) await connectAndList();
  }

  $('qzConnect').onclick = run(async () => {
    await connectAndList();
    toast(printer.connected() ? `QZ Tray connected · ${found.length} printer${found.length === 1 ? '' : 's'} found` : printer.lastError() || 'QZ Tray is not running on this computer.', printer.connected() ? 'success' : 'error');
  });

  async function saveForm() {
    const before = readPrinterSettings();
    const next = { cert: $('qzCert').value, key: $('qzKey').value };
    for (const role of Object.keys(PRINTER_ROLES)) next[role] = { name: $(`printer-${role}`).value, paper: Number($(`paper-${role}`).value) };
    const saved = savePrinterSettings(next);
    // A new certificate only takes effect on a fresh connection.
    if (saved.cert !== before.cert || saved.key !== before.key) { await printer.disconnect(); await connectAndList(); }
    render();
  }

  $('printersForm').addEventListener('submit', run(async event => {
    event.preventDefault();
    await saveForm();
    toast('Printers saved on this device', 'success');
  }));

  // Test print saves what is picked first, so the test shows exactly what real bills will do.
  $('printersForm').addEventListener('click', run(async event => {
    const button = event.target.closest('[data-test-print]');
    if (!button) return;
    await saveForm();
    await testPrint(button.dataset.testPrint);
  }));

  return { open, render };
}
