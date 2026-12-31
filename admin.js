import './frame-guard.js';
import { supabase, isSupabaseConfigured } from './supabaseClient.js';
import { createOmsApi, isOfflineError } from './oms-client.js';
import { indexedStore } from './offline-store.js';
import { createOutbox, applyChanges } from './outbox.js';
import { escapeHTML as e, money, statusLabel as label, nextStatuses, canClaim, indiaDayRange, stepTimes, orderNumber, orderRef, shopStatus, OPENS_AT, CLOSES_AT } from './oms-policy.js';
import { ADMIN_THEMES, readAdminTheme, saveAdminTheme, BOARD_COLUMNS, groupOrders, findNewOrders, customerCancelled, ageLabel, minutesSince, refundSummary, staleBoard, alreadyReached, kitchenStep, entrySteps } from './admin-policy.js';
import { kitchenBillHTML, staffBillHTML } from './kitchen-bill.js';
import { createPrinter, billsFor, PRINTER_ROLES, readPrinterSettings } from './printers.js';
import { createTwoStep } from './admin-two-step.js';
import { createPrinterSettings } from './admin-printers.js';
import { numberTakeaways, takeawayName, istDay, readTakeawayMemo, saveTakeawayMemo } from './takeaway.js';
import { currentMonth, fetchMonthOrders, ordersMonthCSV, monthFileName } from './monthly-export.js';
import { createMenuAdmin } from './admin-menu.js';
import { createCounter } from './admin-counter.js';
import { createCashCount } from './admin-cash.js';
import { createGalleryAdmin } from './admin-gallery.js';
import { pickDeliveryPin, navigateUrl, pinUrl } from './delivery-map.js';
import { createLocationSharer, locationAllowed } from './live-location.js';
import { GSTIN, normalizeBillingSettings, placeOfSupply, financialYear, billingRange, invoicesCSV, creditedTotal, needsCreditNote, rupees2, billDate } from './billing.js';

const SOUND_KEY = 'newform_admin_sound_v1';
const FLASH_MS = 3000;
const ACTIVE_STATUSES = ['new', 'awaiting_payment', 'confirmed', 'preparing', 'ready', 'out_for_delivery'];
const SECTIONS = { orders: ['admin', 'staff', 'kitchen', 'delivery'], counter: ['admin', 'staff'], menu: ['admin'], tickets: ['admin', 'staff'], drivers: ['admin', 'staff'], reports: ['admin', 'staff'], billing: ['admin', 'staff'], settings: ['admin', 'staff', 'kitchen'], owner: ['admin'] };
// Tabs the owner can switch off for restaurant admins and staff (Owner → What restaurant admins can use).
const SECTION_CAP = { counter: 'counter', menu: 'menu', tickets: 'tickets', drivers: 'drivers', reports: 'reports', billing: 'billing' };
const TYPE_ICON = { delivery: 'fa-motorcycle', takeaway: 'fa-bag-shopping', dine_in: 'fa-chair' };
const TYPE_LABEL = { delivery: 'Delivery', takeaway: 'Takeaway', dine_in: 'Dine in' };
const PAYMENT_LABEL = { cod: 'COD', cash: 'Pay at counter', upi: 'UPI', whatsapp: 'WhatsApp', razorpay: 'Online' };
const typeName = type => TYPE_LABEL[type] || label(type);
// "Takeaway 3" for takeaway orders (numbered per India day, see takeaway.js), else the order type.
const whereName = order => order.order_type === 'takeaway' ? takeawayName(order, takeaways) : typeName(order.order_type);
const paymentName = method => PAYMENT_LABEL[method] || label(method);

const $ = id => document.getElementById(id);
const api = createOmsApi(supabase, isSupabaseConfigured);
// Rider's live location for customer tracking (see "live location" below).
const sharer = createLocationSharer({ api, onChange: () => renderShareBar() });
let autoShareTried = false;
const state = { role: null, userId: null, config: {}, section: 'orders', ordersView: 'board', historyPage: 0, detailId: null, reportDays: 1, drivers: [], me: null, billing: null, billPage: 0 };
const seenOrders = new Set();
let primed = false, arrivedAt = new Map(), boardOrders = [], lastBoardHTML = '', channel = null, pollTimer = null, refreshTimer = null, boardVersion = 0, detailVersion = 0, authVersion = 0;
const baseTitle = document.title;

// ---------- small UI helpers ----------
function toast(message, tone = 'info') {
  const item = document.createElement('div');
  item.className = `adm-toast adm-toast-${tone}`;
  item.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  item.textContent = message;
  $('toasts').append(item);
  while ($('toasts').children.length > 3) $('toasts').firstElementChild.remove();
  setTimeout(() => item.remove(), tone === 'error' ? 6000 : 3500);
}

// Disables the triggering control while an action runs and reports failures.
const run = fn => async event => {
  const button = event?.currentTarget;
  if (button?.disabled) return;
  if (button) button.disabled = true;
  try { await fn(event); } catch (error) { report(error); } finally { if (button) button.disabled = false; }
};

// ---------- offline ----------
// The console keeps working through internet drops: it shows the last board this device saw,
// queues order steps and counter sales in the outbox, and sends them once the server answers.
const store = indexedStore();
const IDENTITY_KEY = 'identity';
// Sections that only make sense with the server (they read or change live data directly).
const ONLINE_ONLY = new Set(['menu', 'tickets', 'drivers', 'reports', 'billing', 'settings', 'owner']);
const net = { offline: false, lastSync: null, sessionless: false, offlineToastAt: 0, checkedAt: 0, problem: null, renewedAt: 0 };
const clock = value => new Date(value).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

function report(error) {
  if (!isOfflineError(error)) { toast(error.message, 'error'); return; }
  setOffline(true);
  // One reminder at a time; the offline bar already says it.
  if (Date.now() - net.offlineToastAt > 15000) { net.offlineToastAt = Date.now(); toast("You're offline. That needs the internet.", 'error'); }
}

function setOffline(offline) {
  if (net.offline === offline) return;
  net.offline = offline;
  document.body.classList.toggle('is-offline', offline);
  setLive(!offline);
  renderSyncBar();
  if (!state.role) return;
  if (offline) { if (ONLINE_ONLY.has(state.section)) route(); return; }
  // Back online: send what waited, then reload what was skipped while offline.
  flushOutbox();
  if (isManager() && !state.billing) loadBillingSettings(authVersion);
  if (state.role === 'delivery' && !state.me) loadMyShift(authVersion).catch(report);
  route();
}

const myEntries = () => outbox.entries().filter(entry => entry.userId === state.userId);
const hasUnsent = id => myEntries().some(entry => entry.kind === 'change' && entry.orderId === id && entry.state === 'queued');

function renderSyncBar() {
  const mine = state.role ? myEntries() : [];
  const waiting = mine.filter(entry => entry.state === 'queued').length;
  const failed = mine.filter(entry => entry.state === 'failed').length;
  const parts = [];
  if (net.offline) parts.push(net.lastSync ? `Offline · showing what this device saw at ${clock(net.lastSync)}. New website orders appear when you reconnect.` : 'Offline. New website orders appear when you reconnect.');
  const stale = state.role ? staleBoard(net) : null;
  if (stale) parts.push(stale);
  if (waiting) parts.push(`${waiting} change${waiting === 1 ? '' : 's'} waiting to send`);
  $('syncText').textContent = parts.join(' · ');
  $('syncFailedBtn').hidden = !failed;
  $('syncFailedBtn').textContent = `${failed} couldn't sync`;
  $('syncRetryBtn').hidden = !stale;
  $('syncBar').hidden = !state.role || (!net.offline && !stale && !waiting && !failed);
  $('syncBar').classList.toggle('is-stale', Boolean(stale));
  $('syncBar').classList.toggle('is-offline', net.offline);
  if ($('syncDialog').open) renderSyncDialog();
}

const time = value => new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
// The owner (Max) has everything; everyone else gets what the owner switched on.
const allowed = cap => state.config.owner === true || state.config.access?.[cap] === true;
const can = section => {
  if (!SECTIONS[section]?.includes(state.role)) return false;
  if (section === 'owner') return state.config.owner === true;
  // Everyone who prints sets this device's printers; the restaurant-wide cards stay admin-only (data-cap).
  if (section === 'settings') return true;
  if (section === 'menu') return allowed('menu') || allowed('stock');
  return !SECTION_CAP[section] || allowed(SECTION_CAP[section]);
};
const adminCan = cap => state.role === 'admin' && allowed(cap);
const isManager = () => ['admin', 'staff'].includes(state.role);

// ---------- theme ----------
// Light -> Ivory -> Dark for the console only (its own storage key, see readAdminTheme). It is
// separate from the customer website: neither the theme button here nor Settings -> Website theme
// changes the other. Ivory is the light layout with a warm ivory / coffee-brown palette
// (data-palette="ivory").
const ADMIN_THEME_LABELS = { light: 'Light', ivory: 'Ivory', dark: 'Dark' };
const ADMIN_BAR_COLORS = { light: '#f5f3fa', ivory: '#f2efe7', dark: '#07060b' };
let adminTheme = 'ivory';
function applyTheme(theme) {
  adminTheme = ADMIN_THEMES.includes(theme) ? theme : 'ivory';
  const root = document.documentElement;
  root.dataset.theme = adminTheme === 'dark' ? 'dark' : 'light';
  if (adminTheme === 'ivory') root.dataset.palette = 'ivory';
  else delete root.dataset.palette;
  const label = `Theme: ${ADMIN_THEME_LABELS[adminTheme]} (click to change)`;
  $('themeBtn').title = label;
  $('themeBtn').setAttribute('aria-label', label);
  // Phone browser bar / status bar colour.
  const bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.content = ADMIN_BAR_COLORS[adminTheme];
}
applyTheme(readAdminTheme(globalThis.localStorage) || 'ivory');
$('themeBtn').onclick = () => {
  const next = ADMIN_THEMES[(ADMIN_THEMES.indexOf(adminTheme) + 1) % ADMIN_THEMES.length];
  applyTheme(next);
  saveAdminTheme(globalThis.localStorage, next);
};

// ---------- alerts: sound, title, notifications ----------
let audio = null;
// On by default; only an explicit "off" from this device disables it.
let soundOn = (() => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } })();
function syncSoundButton() {
  $('soundBtn').setAttribute('aria-pressed', String(soundOn));
  $('soundBtn').setAttribute('aria-label', soundOn ? 'Turn off new-order sound' : 'Turn on new-order sound');
  $('soundBtn').querySelector('i').className = soundOn ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark';
}
function syncSoundPrompt() {
  // Browsers block audio until the page is clicked once; say so instead of failing silently.
  $('soundUnlock').hidden = !soundOn || audio?.state === 'running' || !state.role;
}
function unlockAudio() {
  if (!audio) { try { audio = new AudioContext(); } catch { return; } }
  if (audio.state === 'suspended') audio.resume().then(syncSoundPrompt, () => {});
  syncSoundPrompt();
}
function chime() {
  if (!soundOn || !audio || audio.state !== 'running') return;
  const start = audio.currentTime;
  [[880, 0], [1175, 0.18], [1480, 0.36]].forEach(([frequency, offset]) => {
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.type = 'sine'; osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start + offset);
    gain.gain.exponentialRampToValueAtTime(0.35, start + offset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.3);
    osc.connect(gain).connect(audio.destination);
    osc.start(start + offset); osc.stop(start + offset + 0.32);
  });
}
// Browsers only allow audio after a user gesture on the page.
document.addEventListener('pointerdown', () => { if (soundOn) unlockAudio(); }, { capture: true });
$('soundBtn').onclick = () => {
  soundOn = !soundOn;
  try { localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); } catch { /* storage blocked */ }
  if (soundOn) { unlockAudio(); setTimeout(chime, 50); }
  syncSoundButton(); syncSoundPrompt();
  toast(soundOn ? 'New-order sound on' : 'New-order sound off');
};
$('soundUnlock').onclick = () => { unlockAudio(); setTimeout(chime, 80); };
syncSoundButton();

function syncNotifyButton() {
  const button = $('notifyBtn');
  if (!('Notification' in window)) { button.disabled = true; button.textContent = 'Not supported'; return; }
  const permission = Notification.permission;
  button.disabled = permission !== 'default';
  button.textContent = permission === 'granted' ? 'Notifications on' : permission === 'denied' ? 'Blocked in browser settings' : 'Enable notifications';
}
$('notifyBtn').onclick = run(async () => { await Notification.requestPermission(); syncNotifyButton(); });
syncNotifyButton();

function announce(orders) {
  if (!orders.length) return;
  chime();
  if (soundOn && audio?.state !== 'running') $('soundUnlock').classList.add('is-urgent');
  navigator.vibrate?.([200, 100, 200]);
  const first = orders[0];
  const summary = orders.length > 1 ? `${orders.length} new orders` : `New ${typeName(first.order_type).toLowerCase()} order ${orderNumber(first)}`;
  toast(summary, 'success');
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try {
      const note = new Notification('NEWFORM · ' + summary, { body: orders.map(o => `${orderNumber(o)} · ${money(o.total)}`).join('\n'), icon: 'icons/icon-192.png', tag: 'newform-new-order' });
      note.onclick = () => { window.focus(); note.close(); };
    } catch { /* some mobile browsers only allow notifications from a service worker */ }
  }
}

function setNewCount(count) {
  $('newCount').hidden = !count;
  $('newCount').textContent = count;
  document.title = count ? `(${count}) ${baseTitle}` : baseTitle;
}

// ---------- auth gate ----------
function showGate(message, { form = false, code = false, signOut = false } = {}) {
  $('gate').hidden = false;
  $('gateMessage').textContent = message;
  $('signInForm').hidden = !form;
  $('codeForm').hidden = !code;
  $('gateSignOut').hidden = !signOut;
  $('topActions').hidden = true;
  $('adminNav').hidden = true;
  document.querySelectorAll('.adm-section').forEach(section => { section.hidden = true; });
  stopLive();
  setNewCount(0);
}

// Supabase keeps the login in localStorage; when a token refresh fails for lack of internet the
// session reads as empty but the stored login is still there (it is removed on a real sign-out).
function storedLoginUserId() {
  try {
    const key = Object.keys(localStorage).find(name => /^sb-.+-auth-token$/.test(name));
    return key ? JSON.parse(localStorage.getItem(key))?.user?.id || null : null;
  } catch { return null; }
}

async function offlineIdentity(userId) {
  const identity = await store.get(IDENTITY_KEY);
  return identity && identity.userId === userId && SECTIONS.orders.includes(identity.config?.role) ? identity : null;
}

// Set when the server ended this login (not staff pressing Sign out), so the gate can say so.
let loginEnded = false;
async function evaluateSession(session) {
  const version = ++authVersion;
  state.role = null;
  sharer.setOrders([]); autoShareTried = false;
  if (!isSupabaseConfigured) return showGate('The ordering backend is not configured for this build.');
  if (!session) {
    // Offline with an expired token: carry on as the last signed-in user until the internet returns.
    const userId = storedLoginUserId();
    const identity = userId && await offlineIdentity(userId);
    if (version !== authVersion) return;
    if (identity) { net.sessionless = true; return enterConsole(identity, version, { offline: true }); }
    const ended = loginEnded;
    loginEnded = false;
    return showGate(ended ? 'This device was signed out, so new orders are not showing here. Sign in again to see them.' : 'Sign in with your restaurant account.', { form: true });
  }
  net.sessionless = false;
  loginEnded = false;
  showGate('Checking your access…');
  let config;
  try { config = await api('config'); }
  catch (error) {
    if (version !== authVersion) return;
    const identity = isOfflineError(error) && await offlineIdentity(session.user.id);
    if (identity) return enterConsole(identity, version, { offline: true });
    showGate(isOfflineError(error) ? 'No internet connection. Sign in once while online to use this console offline.' : `Could not reach the restaurant server: ${error.message}`, { signOut: true });
    return;
  }
  if (version !== authVersion) return;
  if (config.secondStep) { showGate('Enter the code from your authenticator app.', { code: true, signOut: true }); $('gateCode').focus(); return; }
  if (!SECTIONS.orders.includes(config.role)) return showGate(`${session.user.email} does not have restaurant staff access.`, { signOut: true });
  const identity = { userId: session.user.id, email: session.user.email, config, savedAt: new Date().toISOString() };
  store.set(IDENTITY_KEY, identity).catch(() => {});
  enterConsole(identity, version, { offline: false });
}

async function enterConsole({ userId, config }, version, { offline }) {
  state.role = config.role;
  state.userId = userId;
  state.config = config;
  state.drivers = []; state.me = null;
  $('gate').hidden = true;
  $('topActions').hidden = false;
  $('adminNav').hidden = false;
  document.body.dataset.role = state.role;
  document.querySelectorAll('#adminNav [data-section]').forEach(link => {
    link.hidden = !can(link.dataset.section);
    link.classList.toggle('is-online-only', ONLINE_ONLY.has(link.dataset.section));
  });
  document.querySelectorAll('#section-settings [data-cap]').forEach(card => { card.hidden = !adminCan(card.dataset.cap); });
  // Kitchen and delivery only work the live board.
  document.querySelector('[data-orders-view="history"]').hidden = !isManager();
  $('codSwitch').setAttribute('aria-checked', String(Boolean(config.codEnabled)));
  $('deliverySwitch').setAttribute('aria-checked', String(config.deliveryEnabled !== false));
  showOrderingMode(config.orderingMode);
  showDeliveryPricing(config);
  showPaymentRules(config);
  showSiteTheme(config.siteTheme);
  showSiteUi(config.siteUi);
  showSitePages(config.sitePages);
  showSplashStyle(config.splashStyle);
  $('stockTagSwitch').setAttribute('aria-checked', String(config.stockTag !== false));
  $('addDriverBtn').hidden = !adminCan('drivers');
  $('shiftBox').hidden = true;
  primed = false; seenOrders.clear(); boardOrders = []; lastBoardHTML = '';
  // Show the last board this device saw straight away; the live fetch replaces it.
  const cached = await store.get(boardKey()).catch(() => null);
  if (version !== authVersion) return;
  if (cached?.orders) {
    boardOrders = cached.orders;
    noteTakeaways(boardOrders);
    net.lastSync = cached.at;
    findNewOrders(seenOrders, boardOrders, false); // these were already announced when they arrived
    primed = true;
  }
  net.offline = offline;
  net.checkedAt = Date.now(); net.problem = null;
  document.body.classList.toggle('is-offline', offline);
  setLive(!offline);
  if (state.role === 'delivery' && !offline) loadMyShift(version).catch(report);
  state.billing = null;
  if (isManager() && !offline) loadBillingSettings(version);
  syncSoundPrompt();
  await outbox.load().catch(() => {});
  renderSyncBar();
  startLive(userId);
  route();
  flushOutbox();
  // No "download for offline" button needed: the app, board and counter menu save themselves.
  if (!offline && can('counter')) counter.prefetch().then(checkOfflineReady);
  checkOfflineReady();
}

// "Ready offline" once the app is cached and this device holds the board (and, for the counter, the menu).
async function checkOfflineReady() {
  if (!state.role) return;
  let app = !import.meta.env.PROD;
  try { app ||= Boolean(navigator.serviceWorker?.controller || (await navigator.serviceWorker?.getRegistration?.())?.active); } catch { /* unsupported */ }
  const [board, menu] = await Promise.all([store.get(boardKey()), can('counter') ? store.get('menu:counter') : true].map(read => Promise.resolve(read).catch(() => null)));
  $('offlineReady').hidden = !(app && board && menu);
}

$('signInForm').onsubmit = async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: $('signInEmail').value.trim(), password: $('signInPassword').value });
    if (error) throw error;
    $('signInPassword').value = '';
  } catch (error) { $('gateMessage').textContent = error.message; }
  finally { button.disabled = false; }
};
$('codeForm').onsubmit = async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  try { await twoStep.enterCode(); }
  catch (error) { $('gateMessage').textContent = error.message; }
  finally { button.disabled = false; }
};
const signOut = run(async () => {
  const unsent = state.role ? myEntries().length : 0;
  if (unsent) {
    const choice = await ask({ title: `${unsent} change${unsent === 1 ? '' : 's'} not sent yet`, message: 'They stay on this device and send the next time you sign in here.', choices: [{ label: 'Sign out anyway', value: 'yes', tone: 'danger' }, { label: 'Stay signed in', value: null }] });
    if (!choice) return;
  }
  await forgetOfflineCopy();
  loginEnded = false;
  // Only this device: the default signs the account out everywhere, which froze the other screens.
  await supabase.auth.signOut({ scope: 'local' });
  // Offline without a live session, Supabase has nothing to sign out: return to the sign-in form ourselves.
  if (net.sessionless) { net.sessionless = false; evaluateSession(null); }
});

async function forgetOfflineCopy() {
  try {
    const keys = await store.keys();
    await Promise.all(keys.filter(key => key === IDENTITY_KEY || /^(board|detail|menu):/.test(key)).map(key => store.del(key)));
  } catch { /* storage blocked */ }
}
$('signOutBtn').onclick = signOut;
$('gateSignOut').onclick = signOut;

// ---------- routing ----------
function route() {
  if (!state.role) return;
  let section = location.hash.slice(1) || 'orders';
  if (!can(section)) section = 'orders';
  state.section = section;
  document.querySelectorAll('.adm-section').forEach(element => { element.hidden = element.id !== `section-${section}`; });
  document.querySelectorAll('#adminNav [data-section]').forEach(link => link.toggleAttribute('aria-current', link.dataset.section === section));
  // Offline, server-only sections stay visible but can't be used until the internet returns.
  const blocked = net.offline && ONLINE_ONLY.has(section);
  $(`section-${section}`).inert = blocked;
  $('offlineSectionNote').hidden = !blocked;
  if (blocked) return;
  if (section === 'orders') { renderBoard(); refreshOrders().catch(quiet); }
  if (section === 'menu') menuAdmin.open().catch(quiet);
  if (section === 'counter') {
    counter.open().catch(quiet);
    cashCount.open().catch(quiet);
  }
  if (section === 'tickets') refreshTickets().catch(quiet);
  if (section === 'drivers') refreshDrivers().catch(quiet);
  if (section === 'reports') refreshReports().catch(quiet);
  if (section === 'billing') refreshBilling().catch(quiet);
  if (section === 'owner') refreshOwner().catch(quiet);
  if (section === 'settings') {
    printerSettings.open().catch(quiet);
    twoStep.open().catch(quiet);
    if (adminCan('design')) galleryAdmin.open().catch(quiet);
  }
}
// Background loads: going offline is shown by the offline bar, not a toast per screen.
function quiet(error) {
  if (isOfflineError(error)) setOffline(true);
  else toast(error.message, 'error');
}
window.addEventListener('hashchange', route);

// ---------- live updates ----------
function setLive(ok) {
  $('liveStatus').classList.toggle('is-down', !ok);
  $('liveStatus').title = ok ? 'Live updates on' : net.offline ? 'Offline' : 'Reconnecting…';
}
function queueRefresh(delay = 400) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refreshLive().catch(refreshFailed), delay);
}
// Never leave an old board looking live: say it stopped, and if the login has ended ask to sign in.
async function refreshFailed(error) {
  if (isOfflineError(error)) return setOffline(true);
  setLive(false);
  net.problem = error.message;
  renderSyncBar();
  if (error.status !== 401 || Date.now() - net.renewedAt < 60000) return;
  net.renewedAt = Date.now();
  loginEnded = true;
  // Works: load the board with the new token. Refused: Supabase signs this device out, which opens the gate.
  const { data, error: refused } = await supabase.auth.refreshSession().catch(failure => ({ error: failure }));
  if (refused || !data?.session) return;
  loginEnded = false;
  queueRefresh(0);
}
$('syncRetryBtn').onclick = () => { net.renewedAt = 0; queueRefresh(0); };
async function refreshLive() {
  if (!state.role) return;
  // Signed in offline on an expired token: wait for Supabase to renew it, then start properly.
  if (net.sessionless) return reconnectSession();
  // The board drives new-order alerts, so keep it fresh even while another section is open.
  await refreshBoard();
  if (state.section === 'orders' && state.ordersView === 'history') await refreshHistory();
  if (state.section === 'tickets') await refreshTickets();
  if (state.section === 'drivers') await refreshDrivers();
  if (state.detailId && $('orderDialog').open) await refreshDetail();
  setLive(true);
  if (myEntries().some(entry => entry.state === 'queued')) flushOutbox();
}

async function reconnectSession() {
  const { data } = await supabase.auth.getSession();
  if (data.session) evaluateSession(data.session);
}
function startLive(userId) {
  stopLive();
  channel = supabase.channel('newform-admin-' + userId)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'order_signals' }, () => queueRefresh())
    .subscribe(status => { if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setLive(false); });
  // Polling backs up realtime (e.g. after a phone sleeps); requests stay well under the API rate limit.
  // Behind another window it still checks once a minute, so the new-order sound doesn't rely on realtime alone.
  let polledAt = 0;
  pollTimer = setInterval(() => {
    renderSyncBar();
    if (document.hidden && Date.now() - polledAt < 55000) return;
    polledAt = Date.now();
    queueRefresh(0);
  }, 20000);
}
function stopLive() {
  clearInterval(pollTimer); pollTimer = null;
  clearTimeout(refreshTimer);
  if (channel) { supabase.removeChannel(channel); channel = null; }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.role) queueRefresh(0); });
window.addEventListener('online', () => { if (state.role) queueRefresh(0); });
window.addEventListener('offline', () => { if (state.role) setOffline(true); });

// ---------- orders: live board ----------
async function fetchBoardOrders() {
  const today = indiaDayRange(todayIST());
  if (!isManager()) {
    // The server scopes kitchen/delivery lists to their own active orders.
    const { orders } = await api('list', { mode: state.role });
    return orders.filter(o => ACTIVE_STATUSES.includes(o.order_status) || Date.parse(o.created_at) >= Date.parse(today.start));
  }
  const requests = ACTIVE_STATUSES.map(status => api('list', { mode: 'orders', status }));
  requests.push(api('list', { mode: 'orders', status: 'completed', start: today.start, end: today.end }));
  requests.push(api('list', { mode: 'orders', status: 'cancelled', start: today.start, end: today.end }));
  const results = await Promise.all(requests);
  return results.flatMap(result => result.orders);
}

function itemList(order) {
  return `<ul class="adm-order-items">${order.items.map(item => `<li><b>${e(item.quantity)}×</b><span>${e(item.name)}${item.portion && item.portion !== 'single' ? ` <small>(${e(item.portion)})</small>` : ''}</span></li>`).join('')}</ul>`;
}

// Pay before confirming: what's still to collect, and the button staff press when a UPI payment arrives.
const cashDue = order => Math.max(0, Number(order.total) - Number(order.advance_paid || 0));
const advanceChip = order => Number(order.advance_paid) > 0 && order.payment_status !== 'paid' ? `<span class="adm-chip">${money(order.advance_paid)} paid · ${money(cashDue(order))} due</span>` : '';
const upiButton = order => order.order_status === 'awaiting_payment' && order.advance_method === 'upi' && isManager()
  ? `<button type="button" class="adm-btn adm-btn-primary" data-upi="${e(order.id)}"><i class="fa-solid fa-qrcode"></i> Payment received</button>` : '';

function actionButtons(order, compact = false) {
  const claim = canClaim(order, state.role, state.userId) ? `<button type="button" class="adm-btn adm-step-btn" data-claim="${e(order.id)}"><i class="fa-solid fa-hand"></i> Take this delivery</button>` : '';
  const next = nextStatuses(order, state.role, state.userId);
  const kitchen = kitchenStep(order, next);
  return claim + next.map(status => {
    const cancel = status === 'cancelled';
    if (compact && cancel) return '';
    if (kitchen && !cancel) return `<button type="button" class="adm-btn adm-step-btn adm-kitchen-btn" data-order="${e(order.id)}" data-status="${e(kitchen.status)}"><i class="fa-solid ${kitchen.print ? 'fa-receipt' : 'fa-bell-concierge'}"></i> ${e(kitchen.label)}</button>`;
    return `<button type="button" class="adm-btn ${cancel ? 'adm-btn-danger' : 'adm-step-btn'}" data-order="${e(order.id)}" data-status="${e(status)}">${cancel ? 'Cancel order' : 'Mark ' + e(label(status).toLowerCase())}</button>`;
  }).join('');
}

function orderCard(order) {
  order = withPending(order);
  const waiting = minutesSince(order.created_at);
  const late = ['new', 'confirmed', 'preparing'].includes(order.order_status) && waiting >= 20;
  const payment = order.payment_status === 'paid' ? '<span class="adm-chip adm-chip-ok">Paid</span>' : `<span class="adm-chip">${e(paymentName(order.payment_method))}</span>`;
  // New arrivals flash for FLASH_MS; a negative delay keeps the flash continuous across re-renders.
  const flashAge = arrivedAt.has(order.id) ? Date.now() - arrivedAt.get(order.id) : Infinity;
  const flash = flashAge < FLASH_MS ? ` style="animation-delay:-${flashAge}ms"` : '';
  return `<article class="adm-order${late ? ' is-late' : ''}${order.order_status === 'new' ? ' is-new' : ''}${flash ? ' just-arrived' : ''}${hasUnsent(order.id) ? ' is-pending' : ''}"${flash} data-open="${e(order.id)}" tabindex="0" aria-label="Order ${e(orderNumber(order))}">
    <header><strong class="adm-order-no">${e(orderNumber(order))}</strong><span class="adm-age" title="${e(time(order.created_at))}"><i class="fa-regular fa-clock"></i> ${e(ageLabel(order.created_at))}</span></header>
    <div class="adm-order-meta"><span><i class="fa-solid ${TYPE_ICON[order.order_type] || 'fa-receipt'}"></i> ${e(whereName(order))}${order.table_number ? ' · Table ' + e(order.table_number) : ''}</span>${payment}</div>
    ${order.customer_name ? `<p class="adm-order-name">${e(order.customer_name)}</p>` : ''}
    ${driverLine(order)}
    ${itemList(order)}
    <footer><strong>${money(order.total)}</strong>${order.order_status === 'awaiting_payment' ? `<span class="adm-chip">Awaiting ${order.advance_due ? money(order.advance_due) + (order.advance_method === 'upi' ? ' by UPI' : ' online') : 'payment'}</span>` : advanceChip(order)}<span class="adm-order-actions">${upiButton(order)}${actionButtons(order, true)}</span></footer>
  </article>`;
}

// Who is delivering: shown on open delivery cards once a driver is assigned, or flagged when a ready order has none.
function driverLine(order) {
  if (order.order_type !== 'delivery' || ['completed', 'cancelled'].includes(order.order_status)) return '';
  if (order.assigned_driver && order.assigned_driver === state.userId) return '<div class="adm-order-driver"><span class="adm-chip adm-chip-mine"><i class="fa-solid fa-motorcycle"></i>&nbsp;Your delivery</span></div>';
  if (order.driver?.display_name) return `<div class="adm-order-driver"><span class="adm-chip"><i class="fa-solid fa-motorcycle"></i>&nbsp;${e(order.driver.display_name)}</span></div>`;
  if (['ready', 'out_for_delivery'].includes(order.order_status)) return '<div class="adm-order-driver"><span class="adm-chip adm-chip-warn">No driver yet</span></div>';
  return '';
}

function finishedRow(order) {
  order = withPending(order);
  return `<button type="button" class="adm-row" data-open="${e(order.id)}"><strong>${e(orderNumber(order))}</strong><span>${e(order.customer_name || whereName(order))}</span><span class="adm-badge adm-badge-${e(order.order_status)}">${e(label(order.order_status))}</span><strong>${money(order.total)}</strong></button>`;
}

// ---------- live location (riders) ----------
// While a rider has a delivery on the way, their position goes to the customer's tracking screen.
function myDeliveriesOnTheWay() {
  if (!state.userId) return [];
  return boardOrders.map(withPending).filter(order => order.order_type === 'delivery' && order.assigned_driver === state.userId && order.order_status === 'out_for_delivery').map(order => order.id);
}
function syncLocationSharing() {
  sharer.setOrders(myDeliveriesOnTheWay());
  // After a reload, carry on sharing without a prompt if location is already allowed for this site.
  if (!sharer.sharing() && myDeliveriesOnTheWay().length && !autoShareTried) {
    autoShareTried = true;
    locationAllowed().then(allowed => { if (allowed) sharer.start(); });
  }
  renderShareBar();
}
function renderShareBar() {
  const bar = $('shareBar');
  if (!bar) return;
  const waiting = myDeliveriesOnTheWay().length;
  bar.hidden = !waiting;
  if (!waiting) return;
  const problem = sharer.problem();
  bar.classList.toggle('is-on', sharer.sharing() && !problem);
  bar.innerHTML = sharer.sharing()
    ? `<i class="fa-solid fa-location-arrow"></i><span>${e(problem || 'Sharing your live location with the customer. Keep this screen open while you ride.')}</span>`
    : `<i class="fa-solid fa-location-crosshairs"></i><span>${e(problem || 'Let the customer see you coming.')}</span><button type="button" class="adm-btn adm-btn-primary" id="shareLocationBtn">Share live location</button>`;
  const button = $('shareLocationBtn');
  if (button) button.onclick = () => sharer.start();
}

const boardKey = () => 'board:' + state.userId;
const detailKey = id => 'detail:' + id;

async function refreshBoard() {
  const version = ++boardVersion;
  const before = boardOrders;
  const orders = await fetchBoardOrders();
  if (version !== boardVersion) return;
  boardOrders = [...new Map(orders.map(order => [order.id, order])).values()];
  net.lastSync = new Date().toISOString();
  net.checkedAt = Date.now(); net.problem = null;
  setOffline(false);
  renderSyncBar();
  saveBoard(boardOrders);
  await updateTakeaways();
  if (version !== boardVersion) return;
  const fresh = findNewOrders(seenOrders, boardOrders, primed);
  announce(fresh);
  const dropped = customerCancelled(before, boardOrders);
  if (dropped.length) { chime(); dropped.forEach(order => toast(`${orderNumber(order)} was cancelled by the customer`, 'error')); }
  // Only genuinely new arrivals get the slide-in animation, once.
  const now = Date.now();
  fresh.forEach(order => arrivedAt.set(order.id, now));
  arrivedAt.forEach((at, id) => { if (now - at >= FLASH_MS) arrivedAt.delete(id); });
  primed = true;
  renderBoard();
  // Columns list oldest first, so bring a just-arrived card into view for its flash.
  const newest = fresh.at(-1) && document.querySelector(`#orderBoard [data-open="${CSS.escape(fresh.at(-1).id)}"]`);
  newest?.scrollIntoView({ block: 'nearest' });
  // The day's totals are extra: staff without Reports are refused them, and that must not mark the board as down.
  if (isManager() && can('reports') && state.section === 'orders' && state.ordersView === 'board') await refreshTodayStats(version).catch(() => {});
}

// The device's copy of the board, plus details only for orders still on it.
async function saveBoard(orders) {
  try {
    await store.set(boardKey(), { orders, at: net.lastSync });
    const keep = new Set(orders.map(order => detailKey(order.id)));
    const stale = (await store.keys()).filter(key => key.startsWith('detail:') && !keep.has(key));
    await Promise.all(stale.map(key => store.del(key)));
    if ($('offlineReady').hidden) checkOfflineReady();
  } catch { /* storage blocked: the console still works online */ }
}

function renderBoard() {
  const { columns, finished } = groupOrders(boardOrders.map(withPending));
  setNewCount(columns.new.filter(order => order.order_status === 'new').length);
  syncLocationSharing();
  if (state.section !== 'orders' || state.ordersView !== 'board') return;
  // Delivery staff only act on ready / out-for-delivery orders; kitchen never sees out-for-delivery.
  const visible = BOARD_COLUMNS.filter(column => state.role === 'delivery' ? ['ready', 'out'].includes(column.key) : state.role === 'kitchen' ? column.key !== 'out' : true);
  $('orderBoard').style.setProperty('--board-cols', visible.length);
  const boardHTML = visible.map(column => `<section class="adm-column adm-column-${column.key}" aria-label="${e(column.title)}">
    <h3>${e(column.title)} <span>${columns[column.key].length}</span></h3>
    <div class="adm-column-body">${columns[column.key].map(orderCard).join('') || '<p class="adm-empty">Nothing here</p>'}</div>
  </section>`).join('');
  // Ages change every minute; skip identical re-renders so hover and focus aren't disturbed.
  if (boardHTML !== lastBoardHTML) {
    // Rebuilding the columns would reset their scroll, so carry each column's position over.
    const scrolls = new Map([...$('orderBoard').querySelectorAll('.adm-column')].map(column => [column.className, column.querySelector('.adm-column-body').scrollTop]));
    $('orderBoard').innerHTML = boardHTML; lastBoardHTML = boardHTML;
    $('orderBoard').querySelectorAll('.adm-column').forEach(column => { column.querySelector('.adm-column-body').scrollTop = scrolls.get(column.className) || 0; });
  }
  $('finishedCount').textContent = `(${finished.length})`;
  $('finishedList').innerHTML = finished.map(finishedRow).join('') || '<p class="adm-empty">No finished orders yet today.</p>';
  $('finishedWrap').hidden = !isManager() && state.role !== 'delivery';
}

async function refreshTodayStats(version) {
  const range = indiaDayRange(todayIST());
  const stats = await api('analytics', { start: range.start, end: range.end });
  if (version !== boardVersion) return;
  $('todayStats').innerHTML = [['Orders today', stats.orders], ...(stats.sales != null ? [['Sales', money(stats.sales)]] : []), ['Received', money(stats.revenue)], ['Completed', stats.completed], ['Cancelled', stats.cancelled]]
    .map(([title, value]) => `<div class="adm-stat"><small>${e(title)}</small><strong>${e(value)}</strong></div>`).join('');
}

async function refreshOrders() {
  if (state.ordersView === 'history') await refreshHistory();
  else await refreshBoard();
}

document.querySelectorAll('[data-orders-view]').forEach(button => button.onclick = () => {
  state.ordersView = button.dataset.ordersView;
  document.querySelectorAll('[data-orders-view]').forEach(other => other.setAttribute('aria-selected', String(other === button)));
  $('ordersBoardView').hidden = state.ordersView !== 'board';
  $('ordersHistoryView').hidden = state.ordersView !== 'history';
  refreshOrders().catch(report);
});

// ---------- orders: history ----------
$('histStatus').innerHTML += ['new', 'confirmed', 'preparing', 'ready', 'out_for_delivery', 'completed', 'cancelled', 'awaiting_payment'].map(status => `<option value="${status}">${e(label(status))}</option>`).join('');
$('histFrom').value = $('histTo').value = todayIST();
$('historyFilters').onsubmit = event => { event.preventDefault(); state.historyPage = 0; refreshHistory().catch(error => toast(error.message, 'error')); };
$('histPrev').onclick = run(async () => { state.historyPage = Math.max(0, state.historyPage - 1); await refreshHistory(); });
$('histNext').onclick = run(async () => { state.historyPage++; await refreshHistory(); });

// "Download month": every order of the chosen month as a spreadsheet (CSV), read through the same staff order list.
$('exportMonth').value = currentMonth();
$('monthExport').onsubmit = event => {
  event.preventDefault();
  run(async () => {
    if (!isManager()) return;
    const month = $('exportMonth').value || currentMonth();
    const { orders, count, complete } = await fetchMonthOrders(api, month);
    if (!orders.length) { toast('No orders in that month.'); return; }
    if (!complete) toast(`Downloaded ${orders.length} of ${count} orders. Try again for the rest.`, 'error');
    const url = URL.createObjectURL(new Blob([ordersMonthCSV(orders)], { type: 'text/csv;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: monthFileName(month) });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  })({ currentTarget: $('exportMonthBtn') });
};

async function refreshHistory() {
  if (!isManager()) return;
  const start = $('histFrom').value ? indiaDayRange($('histFrom').value).start : null;
  const end = $('histTo').value ? indiaDayRange($('histTo').value).end : null;
  const { orders, count } = await api('list', { mode: 'orders', page: state.historyPage, start, end, status: $('histStatus').value, type: $('histType').value, search: $('histSearch').value.trim() });
  $('historyList').innerHTML = orders.map(order => `<button type="button" class="adm-row" data-open="${e(order.id)}">
      <strong>${e(orderNumber(order))}</strong><span>${e(time(order.created_at))}</span><span>${e(order.customer_name || '')}</span>
      <span class="adm-badge adm-badge-${e(order.order_status)}">${e(label(order.order_status))}</span><strong>${money(order.total)}</strong></button>`).join('')
    || '<p class="adm-empty">No orders match these filters.</p>';
  $('histPrev').disabled = state.historyPage === 0;
  $('histNext').disabled = (state.historyPage + 1) * 30 >= count;
  $('histPage').textContent = `${count} orders · page ${state.historyPage + 1}`;
}

// ---------- order detail ----------
async function openOrder(id) {
  state.detailId = id;
  $('orderDialogTitle').textContent = 'Order'; // the daily number arrives with the detail fetch
  $('orderDialogBody').innerHTML = '<p class="adm-empty">Loading order…</p>';
  if (!$('orderDialog').open) $('orderDialog').showModal();
  await refreshDetail();
}

async function refreshDetail() {
  const id = state.detailId, version = ++detailVersion;
  // Managers need the roster for the driver picker; it is fetched once and dropped after any assignment.
  const [{ order: fetched, events, tickets, invoice, payment, refunds = [], offlineCopy = false }] = await Promise.all([loadDetail(id), isManager() && !state.drivers.length ? loadDrivers().catch(() => {}) : null]);
  if (version !== detailVersion || id !== state.detailId) return;
  if (!fetched) { $('orderDialogBody').innerHTML = '<p class="adm-empty">This order is not saved on this device. Open it again when you are back online.</p>'; return; }
  const o = withPending(fetched);
  $('orderDialogTitle').textContent = `Order ${orderNumber(o)}`;
  const body = $('orderDialogBody');
  // Keep a half-written ticket reply intact during live refreshes.
  if (body.contains(document.activeElement) && document.activeElement.matches('textarea, input, select')) return;
  if ([...body.querySelectorAll('textarea')].some(field => field.value)) return;
  const steps = ['new', 'confirmed', 'preparing', 'ready', ...(o.order_type === 'delivery' ? ['out_for_delivery'] : []), 'completed'];
  const current = steps.indexOf(o.order_status);
  const reached = stepTimes(events);
  const canCash = state.role !== 'kitchen' && (state.role !== 'delivery' || o.assigned_driver === state.userId) && o.payment_method !== 'razorpay' && o.payment_status !== 'paid' && o.order_status !== 'cancelled';
  const hasPin = o.delivery_latitude != null && o.delivery_longitude != null;
  const canMovePin = o.order_type === 'delivery' && isManager() && !['completed', 'cancelled'].includes(o.order_status);
  body.innerHTML = `${offlineCopy ? '<p class="adm-offline-copy"><i class="fa-solid fa-cloud-arrow-down"></i> Offline copy. Payments, invoices, drivers and replies need the internet.</p>' : ''}
    <div class="adm-detail-status"><span class="adm-badge adm-badge-${e(o.order_status)}">${e(label(o.order_status))}${o.cancelled_by_customer ? ' by customer' : ''}</span><span class="adm-muted">Placed ${e(time(o.created_at))} · ${e(ageLabel(o.created_at))} ago · Ref ${e(orderRef(o))}</span></div>
    ${o.order_status === 'cancelled' ? '' : `<ol class="adm-steps">${steps.map((step, index) => `<li class="${index < current ? 'done' : index === current ? 'current' : ''}"><span>${e(label(step))}</span>${reached.has(step) ? `<small>${e(new Date(reached.get(step)).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }))}</small>` : ''}</li>`).join('')}</ol>`}
    <div class="adm-detail-actions">${actionButtons(o)}${canReprint(o) ? '<button type="button" class="adm-btn" id="kitchenBillBtn"><i class="fa-solid fa-print"></i> Reprint kitchen bill</button>' : ''}${canReprint(o) && isManager() && billsFor(o).includes('staff') ? '<button type="button" class="adm-btn" id="staffBillBtn"><i class="fa-solid fa-print"></i> Reprint staff bill</button>' : ''}${canCash ? '<button type="button" class="adm-btn" id="cashBtn"><i class="fa-solid fa-money-bill-wave"></i> Cash received</button>' : ''}</div>
    <section class="adm-detail-block"><h3>Items</h3>
      <ul class="adm-items">${o.items.map(item => `<li><span>${e(item.quantity)} × ${e(item.name)}${item.portion && item.portion !== 'single' ? ` <small>(${e(item.portion)})</small>` : ''}</span><strong>${money(item.quantity * item.price)}</strong></li>`).join('')}</ul>
      <dl class="adm-totals"><dt>Subtotal</dt><dd>${money(o.subtotal)}</dd><dt>GST</dt><dd>${money(o.tax)}</dd>${o.order_type === 'delivery' ? `<dt>Delivery${o.delivery_distance_m != null ? ` · ${(o.delivery_distance_m / 1000).toFixed(1)} km` : ''}</dt><dd>${money(o.delivery_fee || 0)}</dd>` : ''}<dt class="adm-total">Total</dt><dd class="adm-total">${money(o.total)}</dd></dl>
    </section>
    ${invoiceBlock(o, invoice)}
    ${refundBlock(o, payment, refunds)}
    <section class="adm-detail-block"><h3>${e(whereName(o))}</h3>
      ${o.customer_name ? `<p><strong>${e(o.customer_name)}</strong></p>` : ''}
      ${o.phone ? `<p><a class="adm-link" href="tel:${e(o.phone.replace(/[^0-9+]/g, ''))}"><i class="fa-solid fa-phone"></i> ${e(o.phone)}</a></p>` : ''}
      ${o.table_number ? `<p>Table ${e(o.table_number)}</p>` : ''}
      ${o.delivery_address ? `<p class="adm-pre adm-directions">${e(o.delivery_address)}</p>` : ''}
      ${o.order_type === 'delivery' ? `<div class="adm-pin-actions">
        ${hasPin ? `<a class="adm-btn adm-btn-primary" href="${e(navigateUrl(o.delivery_latitude, o.delivery_longitude))}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-diamond-turn-right"></i> Navigate</a>` : '<span class="adm-muted">No delivery pin on this order.</span>'}
        ${o.phone ? `<a class="adm-btn" href="tel:${e(o.phone.replace(/[^0-9+]/g, ''))}"><i class="fa-solid fa-phone"></i> Call customer</a>` : ''}
        ${hasPin ? `<a class="adm-btn" href="${e(pinUrl(o.delivery_latitude, o.delivery_longitude))}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-location-dot"></i> View pin</a>` : ''}
        ${canMovePin ? `<button type="button" class="adm-btn" id="movePinBtn"><i class="fa-solid fa-up-down-left-right"></i> ${hasPin ? 'Move pin' : 'Set pin'}</button>` : ''}
      </div>` : ''}
      <p class="adm-muted">Payment: ${e(o.payment_method === 'cod' ? 'Cash on delivery' : paymentName(o.payment_method))} · ${e(label(o.payment_status))}</p>
    </section>
    ${driverBlock(o)}
    <details class="adm-detail-block"><summary>Activity (${events.length})</summary><ul class="adm-events">${events.map(event => `<li><small>${e(time(event.created_at))}</small> ${e(label(event.detail))}</li>`).join('')}</ul></details>
    <div id="orderTickets"></div>`;
  body.querySelectorAll('[data-status]').forEach(button => button.onclick = run(() => requestStatus(o, button.dataset.status)));
  if ($('cashBtn')) $('cashBtn').onclick = run(() => requestCash(o));
  if ($('kitchenBillBtn')) $('kitchenBillBtn').onclick = () => printBills(o, ['kitchen']).catch(report);
  if ($('staffBillBtn')) $('staffBillBtn').onclick = () => printBills(o, ['staff']).catch(report);
  if ($('movePinBtn')) $('movePinBtn').onclick = run(() => movePin(o));
  if ($('driverPick')) $('driverPick').onchange = run(async () => {
    const select = $('driverPick'); select.disabled = true;
    try { await assignDriver(o, select.value || null); } catch (error) { select.value = o.assigned_driver || ''; throw error; } finally { select.disabled = false; select.blur(); }
  });
  if ($('releaseBtn')) $('releaseBtn').onclick = run(() => releaseOrder(o));
  if ($('issueInvoiceBtn')) $('issueInvoiceBtn').onclick = run(async () => { await api('issue_invoice', { id: o.id }); toast('Invoice issued', 'success'); await refreshDetail(); });
  if ($('creditBtn')) $('creditBtn').onclick = run(() => openCreditNote(o.id));
  if ($('refundBtn')) $('refundBtn').onclick = () => openRefund(o, payment, refunds);
  if (isManager()) renderTickets(o, tickets);
}

// Staff correct the pin after the customer phones; the rider's Navigate button follows it.
async function movePin(o) {
  const start = o.delivery_latitude != null ? { lat: Number(o.delivery_latitude), lng: Number(o.delivery_longitude) } : null;
  const pin = await pickDeliveryPin({ start, maxKm: Number($('deliveryMaxKm')?.value) || 6, title: `Move pin · Order ${orderNumber(o)}`, confirmLabel: 'Save new pin' });
  if (!pin) return;
  await api('move_pin', { id: o.id, lat: pin.lat, lng: pin.lng });
  toast('Delivery pin moved', 'success');
  await refreshDetail();
}

// Live detail when online; offline, the copy saved when it was last opened, or the board's copy.
async function loadDetail(id) {
  try {
    const detail = await api('detail', { id });
    store.set(detailKey(id), detail).catch(() => {});
    return detail;
  } catch (error) {
    if (!isOfflineError(error)) throw error;
    setOffline(true);
    const saved = await store.get(detailKey(id)).catch(() => null);
    const board = findOrder(id);
    if (saved) return { ...saved, order: board ? { ...saved.order, ...board } : saved.order, offlineCopy: true };
    return { order: board || null, events: [], tickets: [], invoice: null, payment: null, refunds: [], offlineCopy: true };
  }
}

function driverBlock(o) {
  if (o.order_type !== 'delivery') return '';
  const closed = ['completed', 'cancelled'].includes(o.order_status);
  const phone = o.driver?.phone && state.role !== 'delivery' ? ` · <a class="adm-link" href="tel:${e(o.driver.phone.replace(/[^0-9+]/g, ''))}"><i class="fa-solid fa-phone"></i> ${e(o.driver.phone)}</a>` : '';
  const current = o.driver?.display_name ? `<p><strong>${e(o.driver.display_name)}</strong>${phone}</p>` : '<p class="adm-muted">No driver assigned yet.</p>';
  if (isManager() && !closed) {
    // Only active, on-shift drivers can take new work; the current driver stays listed so the select shows them.
    const options = state.drivers.filter(d => d.active && (d.on_shift || d.id === o.assigned_driver));
    return `<section class="adm-detail-block"><h3>Driver</h3>
      <div class="adm-driver-pick"><select id="driverPick" aria-label="Assign driver"><option value="">No driver</option>${options.map(d => `<option value="${e(d.id)}"${d.id === o.assigned_driver ? ' selected' : ''}>${e(d.name)}${d.on_shift ? ` · ${e(d.active_orders)} active` : ' · off shift'}</option>`).join('')}</select></div>
      ${options.length ? '' : '<p class="adm-muted">No drivers are on shift. Start a shift from the Drivers page.</p>'}
      ${phone ? `<p class="adm-muted">Call ${e(o.driver.display_name)}${phone}</p>` : ''}</section>`;
  }
  if (state.role === 'delivery' && o.assigned_driver === state.userId && o.order_status === 'ready') {
    return '<section class="adm-detail-block"><h3>Driver</h3><p>This delivery is yours.</p><div><button type="button" class="adm-btn" id="releaseBtn">Hand back to the restaurant</button></div></section>';
  }
  return `<section class="adm-detail-block"><h3>Driver</h3>${current}</section>`;
}

async function assignDriver(order, driverId) {
  await api('assign', { id: order.id, driver: driverId });
  const name = state.drivers.find(d => d.id === driverId)?.name;
  toast(driverId ? `${orderNumber(order)} assigned to ${name || 'driver'}` : `${orderNumber(order)} has no driver now`, 'success');
  state.drivers = [];
  queueRefresh(0);
}

async function claimOrder(order) {
  await api('assign', { id: order.id, driver: state.userId });
  toast(`${orderNumber(order)} is yours. Mark it out for delivery when you leave.`, 'success');
  queueRefresh(0);
}

async function releaseOrder(order) {
  const choice = await ask({ title: `Hand back ${orderNumber(order)}?`, message: 'Another driver will be able to take it.', choices: [{ label: 'Hand back', value: 'yes', tone: 'danger' }, { label: 'Keep it', value: null }] });
  if (!choice) return;
  await api('assign', { id: order.id, driver: null });
  toast(`${orderNumber(order)} handed back`);
  queueRefresh(0);
}

function renderTickets(order, tickets) {
  const target = $('orderTickets');
  target.innerHTML = tickets.length ? `<section class="adm-detail-block"><h3>Support</h3>${tickets.map(ticket => `<div class="adm-ticket">
      <header><strong>${e(ticket.subject)}</strong><span class="adm-badge">${e(label(ticket.status))}</span></header>
      ${ticket.ticket_messages.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(message => `<p class="adm-msg adm-msg-${message.author_role === 'customer' ? 'customer' : 'staff'}"><small>${e(message.author_role)} · ${e(time(message.created_at))}</small>${e(message.message)}</p>`).join('')}
      <form data-ticket="${e(ticket.id)}" class="adm-form">
        <label>Reply<textarea name="message" rows="2" maxlength="2000" required></textarea></label>
        <div class="adm-form-row"><label>Status<select name="status">${['open', 'in_progress', 'resolved'].map(status => `<option value="${status}"${status === ticket.status ? ' selected' : ''}>${e(label(status))}</option>`).join('')}</select></label><button type="submit" class="adm-btn adm-btn-primary">Send reply</button></div>
      </form></div>`).join('')}</section>` : '';
  target.querySelectorAll('form').forEach(form => form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button'); if (button.disabled) return; button.disabled = true;
    try {
      const fields = new FormData(form);
      await api('ticket', { id: order.id, ticketId: form.dataset.ticket, message: fields.get('message'), status: fields.get('status') });
      form.reset(); document.activeElement?.blur();
      toast('Reply sent', 'success');
      await refreshDetail();
    } catch (error) { toast(error.message, 'error'); } finally { button.disabled = false; }
  });
}

// ---------- undoable actions ----------
// Changes wait a few seconds in the outbox before going out so any of them can be undone, and
// stay there (on this device) until the server confirms them, even across reloads and outages.
const UNDO_MS = 6000;
const undoNotes = new Map(); // outbox entry id -> undo toast

const outbox = createOutbox({
  store,
  send: sendEntry,
  isOffline: isOfflineError,
  onChange: () => { renderSyncBar(); if (state.role) renderBoard(); },
});

function withPending(order) {
  return applyChanges(order, myEntries());
}

function findOrder(id) {
  return boardOrders.find(order => order.id === id);
}

function rerender() {
  renderBoard();
  if (state.detailId && $('orderDialog').open) refreshDetail().catch(quiet);
}

function undoToast(message, onUndo) {
  const item = document.createElement('div');
  item.className = 'adm-toast adm-toast-undo';
  item.setAttribute('role', 'status');
  item.style.setProperty('--undo-ms', UNDO_MS + 'ms');
  item.innerHTML = `<span>${e(message)}</span><button type="button" class="adm-undo-btn"><i class="fa-solid fa-rotate-left"></i> Undo</button><i class="adm-undo-bar" aria-hidden="true"></i>`;
  item.querySelector('button').onclick = () => { item.remove(); onUndo(); };
  $('toasts').append(item);
  return item;
}

async function sendEntry(entry) {
  if (entry.kind === 'counter') return api('counter_order', { ...entry.payload, soldAt: entry.soldAt });
  // Each step is checked on its own, so a resend after a lost reply skips the steps already done.
  const step = async (change, call) => {
    try { await call(); } catch (error) {
      if (isOfflineError(error)) throw error;
      // Refused: maybe it was done already (another device, or a reply lost on the way back).
      const current = await api('detail', { id: entry.orderId }).then(detail => detail.order, lookup => { if (isOfflineError(lookup)) throw lookup; return null; });
      if (!alreadyReached(current, change)) throw error;
    }
  };
  if (entry.cash) await step({ cash: true }, () => api('cash', { id: entry.orderId }));
  for (const status of entrySteps(entry)) await step({ status }, () => api('transition', { id: entry.orderId, status }));
  return { ok: true };
}

function syncedMessage(entry, response) {
  if (entry.kind !== 'counter') return null;
  const invoice = response?.invoice?.invoice_no ? ` · invoice ${response.invoice.invoice_no}` : '';
  return `Offline bill ${entry.provisional} saved as ${orderNumber(response.order)}${invoice}`;
}

async function flushOutbox() {
  if (!state.userId || !state.role || net.sessionless) return;
  const userId = state.userId;
  const result = await outbox.flush(userId, {
    onSent: (entry, response) => { const message = syncedMessage(entry, response); if (message) toast(message, 'success'); },
    onFailed: (entry, error) => toast(`Couldn't sync ${entry.label}: ${error.message}`, 'error'),
  }).catch(() => ({ sent: 0, offline: false }));
  if (userId !== state.userId) return;
  if (result.offline) setOffline(true);
  if (result.sent) { setOffline(false); queueRefresh(0); }
}

async function queueChange(order, change, message) {
  // A second change to the same order sends the waiting one now, so steps stay in order.
  for (const prior of myEntries().filter(entry => entry.kind === 'change' && entry.orderId === order.id && entry.holdUntil > Date.now())) {
    undoNotes.get(prior.id)?.remove(); undoNotes.delete(prior.id);
    await outbox.release(prior.id);
  }
  const entry = await outbox.add({ kind: 'change', userId: state.userId, orderId: order.id, status: change.status || null, via: change.via?.length ? change.via : null, cash: Boolean(change.cash), label: message, holdUntil: Date.now() + UNDO_MS });
  const note = undoToast(message, async () => {
    undoNotes.delete(entry.id);
    if (await outbox.cancel(entry.id)) { toast(`Undone: ${message}`); rerender(); }
    else toast('Already sent, too late to undo', 'error');
  });
  undoNotes.set(entry.id, note);
  setTimeout(() => {
    if (undoNotes.get(entry.id) === note) { note.remove(); undoNotes.delete(entry.id); }
    flushOutbox();
  }, UNDO_MS + 50);
  rerender();
}

// Leaving the page ends the undo window: send now. Anything that can't go stays in the outbox.
const releaseHeld = () => Promise.all(myEntries().filter(entry => entry.holdUntil > Date.now()).map(entry => {
  undoNotes.get(entry.id)?.remove(); undoNotes.delete(entry.id);
  return outbox.release(entry.id);
})).then(flushOutbox);
document.addEventListener('visibilitychange', () => { if (document.hidden && state.role && myEntries().some(entry => entry.holdUntil > Date.now())) releaseHeld(); });
window.addEventListener('beforeunload', event => {
  if (!state.role || !myEntries().some(entry => entry.state === 'queued')) return;
  releaseHeld();
  event.preventDefault();
});

// "Couldn't sync": steps and sales the server refused. Staff retry them or let them go.
function renderSyncDialog() {
  const mine = myEntries().sort((a, b) => a.seq - b.seq);
  const row = entry => `<li class="adm-sync-row${entry.state === 'failed' ? ' is-failed' : ''}">
      <div><strong>${e(entry.label)}</strong><small>${e(time(entry.createdAt))}${entry.state === 'failed' ? ' · ' + e(entry.error || 'Refused') : entry.holdUntil > Date.now() ? ' · can still be undone' : ' · waiting to send'}</small></div>
      ${entry.state === 'failed' ? `<div class="adm-sync-actions"><button type="button" class="adm-btn" data-sync-retry="${e(entry.id)}">Retry</button><button type="button" class="adm-btn adm-btn-ghost" data-sync-drop="${e(entry.id)}">Discard</button></div>` : ''}
    </li>`;
  $('syncList').innerHTML = mine.map(row).join('') || '<li class="adm-empty">Everything is sent.</li>';
}
$('syncFailedBtn').onclick = () => { renderSyncDialog(); $('syncDialog').showModal(); };
$('syncList').addEventListener('click', run(async event => {
  const retry = event.target.closest('[data-sync-retry]'), drop = event.target.closest('[data-sync-drop]');
  if (retry) { await outbox.retry(retry.dataset.syncRetry); await flushOutbox(); }
  if (drop) {
    const entry = myEntries().find(item => item.id === drop.dataset.syncDrop);
    if (!entry) return;
    const sale = entry.kind === 'counter';
    const choice = await ask({ title: sale ? `Discard bill ${entry.provisional}?` : 'Discard this change?', message: sale ? 'This paid sale will not be recorded in the system. Only do this if you have recorded it another way.' : `"${entry.label}" will not be sent. Check the order on the board.`, choices: [{ label: 'Discard', value: 'yes', tone: 'danger' }, { label: 'Keep it', value: null }] });
    if (choice) await outbox.remove(entry.id);
  }
  renderSyncDialog();
}));

// Small in-page confirm with explicit choices (replaces the browser's confirm()).
function ask({ title, message, choices }) {
  const dialog = $('askDialog');
  $('askTitle').textContent = title;
  $('askMessage').textContent = message;
  $('askChoices').innerHTML = choices.map((choice, index) => `<button type="button" class="adm-btn ${choice.tone === 'danger' ? 'adm-btn-danger' : choice.tone === 'primary' ? 'adm-btn-primary' : ''}" data-choice="${index}">${e(choice.label)}</button>`).join('');
  return new Promise(resolve => {
    let settled = false;
    const finish = value => { if (settled) return; settled = true; if (dialog.open) dialog.close(); resolve(value); };
    dialog.addEventListener('close', () => finish(null), { once: true });
    $('askChoices').querySelectorAll('[data-choice]').forEach(button => button.onclick = () => finish(choices[Number(button.dataset.choice)].value));
    dialog.showModal();
    $('askChoices').querySelector('.adm-btn-primary, .adm-btn-danger, .adm-btn')?.focus();
  });
}

const unpaidCash = order => order.payment_status !== 'paid' && order.payment_method !== 'razorpay' && state.role !== 'kitchen';

// ---------- printing ----------
// Sending an order to the kitchen prints its bills (printers.js billsFor): dine in and takeaway get a
// kitchen bill and a staff bill, delivery the kitchen bill only. Each goes to the printer chosen in
// Settings → Printers through QZ Tray, with no print window; any bill that can't (no printer chosen
// on this device, QZ Tray not running) comes up in the browser's print window instead, all together.
const canReprint = order => ['admin', 'staff', 'kitchen'].includes(state.role) && ['confirmed', 'preparing', 'ready'].includes(order.order_status);
const printer = createPrinter();
const BILLS = { kitchen: kitchenBillHTML, staff: staffBillHTML };
let takeaways = readTakeawayMemo(todayIST());

function noteTakeaways(orders, complete = false) {
  const day = todayIST();
  takeaways = numberTakeaways(orders, day, readTakeawayMemo(day), { complete });
  saveTakeawayMemo(day, takeaways);
}

// Managers number takeaways from the server's full list of today's takeaway orders, fetched only
// when one on the board has no number yet. Kitchen screens (and offline) number what they can see
// and never change a number already shown.
async function updateTakeaways(force = false) {
  const day = todayIST();
  const missing = boardOrders.some(order => order.order_type === 'takeaway' && istDay(order.created_at) === day && !takeaways[order.id]);
  if (isManager() && !net.offline && (force || missing)) {
    try {
      const today = indiaDayRange(day), all = [];
      for (let page = 0; page < 20; page++) {
        const { orders, count } = await api('list', { mode: 'orders', type: 'takeaway', start: today.start, end: today.end, page });
        all.push(...orders);
        if (!orders.length || all.length >= count) break;
      }
      return noteTakeaways(all, true);
    } catch { /* offline or refused: fall back to the board */ }
  }
  noteTakeaways(boardOrders);
}

async function billOrder(order) {
  if (order.order_type !== 'takeaway') return order;
  if (!takeaways[order.id]) await updateTakeaways(true);
  if (!takeaways[order.id]) noteTakeaways([...boardOrders, order]);
  return { ...order, takeaway_number: takeaways[order.id] || null };
}

function browserPrint(parts) {
  $('kitchenBill').innerHTML = parts.join('');
  document.body.classList.add('is-printing-kitchen');
  const done = () => { document.body.classList.remove('is-printing-kitchen'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1000);
}

// parts: [{ kind: 'kitchen' | 'staff', html }]. Returns the kinds QZ Tray printed.
async function printParts(parts) {
  const sent = [], viaBrowser = [];
  for (const { kind, html } of parts) {
    try { if (await printer.printTo(kind, html)) { sent.push(kind); continue; } }
    catch (error) { toast(`${PRINTER_ROLES[kind]}: ${error?.message || error}. Opening the print window instead.`, 'error'); }
    viaBrowser.push(html);
  }
  if (viaBrowser.length) browserPrint(viaBrowser);
  return sent;
}

async function printBills(order, kinds = billsFor(order)) {
  const bill = await billOrder(order);
  return printParts(kinds.map(kind => ({ kind, html: BILLS[kind](bill) })));
}

async function testPrint(kind) {
  const html = `<div class="rcpt"><h1>NEWFORM</h1><p class="rcpt-c">Test print</p><p class="kot-no">${e(PRINTER_ROLES[kind])}</p>
    <p class="rcpt-c">${e(new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }))}</p>
    <p class="rcpt-c">${kind === 'kitchen' ? 'Kitchen bills' : 'Staff bills'} will print here.</p></div>`;
  const chosen = readPrinterSettings()[kind].name;
  const sent = await printParts([{ kind, html }]);
  printerSettings.render();
  if (sent.length) toast(`Test print sent to ${chosen}`, 'success');
  else toast(chosen ? 'QZ Tray is not connected, so the test opened the print window.' : 'No printer chosen for this bill yet, so the test opened the print window.', 'error');
}

async function requestStatus(order, status) {
  order = withPending(order);
  const kitchen = kitchenStep(order, nextStatuses(order, state.role, state.userId));
  if (kitchen?.status === status && kitchen.print) {
    const kinds = billsFor(order);
    printBills(order, kinds).catch(report);
    return queueChange(order, { status, via: kitchen.via }, `${orderNumber(order)} sent to kitchen · ${kinds.includes('staff') ? 'kitchen and staff bills' : 'kitchen bill'} printed`);
  }
  if (kitchen?.status === status && kitchen.check) {
    const qty = order.items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
    const choice = await ask({ title: `Food for ${orderNumber(order)} is here?`, message: `Check the kitchen bill that came with the food says Order ${orderNumber(order)} (${order.items.length} item${order.items.length === 1 ? '' : 's'}, ${qty} qty). It then moves to Ready.`,
      choices: [{ label: `Yes, mark ${orderNumber(order)} cooked`, value: 'yes', tone: 'primary' }, { label: 'Go back', value: null }] });
    if (!choice) return;
    return queueChange(order, { status }, `${orderNumber(order)} cooked → Ready`);
  }
  if (status === 'cancelled') {
    const choice = await ask({ title: `Cancel ${orderNumber(order)}?`, message: 'The customer will see this order as cancelled.', choices: [{ label: 'Cancel order', value: 'yes', tone: 'danger' }, { label: 'Keep order', value: null }] });
    if (!choice) return;
    return queueChange(order, { status }, `${orderNumber(order)} cancelled`);
  }
  if (status === 'completed' && unpaidCash(order)) {
    // Double-check the money before closing an unpaid cash / COD / WhatsApp order.
    const choice = await ask({ title: `Did you receive ${money(cashDue(order))}?`, message: `${orderNumber(order)} · ${paymentName(order.payment_method)} · not marked paid yet.`,
      choices: [{ label: `Yes, ${money(cashDue(order))} received`, value: 'paid', tone: 'primary' }, { label: 'Not yet, complete anyway', value: 'unpaid' }, { label: 'Go back', value: null }] });
    if (!choice) return;
    return queueChange(order, { status, cash: choice === 'paid' }, `${orderNumber(order)} completed · ${choice === 'paid' ? 'paid' : 'unpaid'}`);
  }
  // The rider's own tap on "out for delivery" starts sharing their location for this order.
  if (status === 'out_for_delivery' && order.assigned_driver === state.userId) {
    sharer.setOrders([...myDeliveriesOnTheWay(), order.id]);
    sharer.start();
  }
  return queueChange(order, { status }, `${orderNumber(order)} → ${label(status)}`);
}

async function requestCash(order) {
  const choice = await ask({ title: `Did you receive ${money(cashDue(order))}?`, message: `${orderNumber(order)} will be marked as paid.`, choices: [{ label: 'Yes, received', value: 'paid', tone: 'primary' }, { label: 'Go back', value: null }] });
  if (choice) await queueChange(withPending(order), { cash: true }, `${orderNumber(order)} marked paid`);
}

$('orderDialog').addEventListener('close', () => { state.detailId = null; detailVersion++; });

async function confirmUpi(order) {
  const choice = await ask({ title: `Did ${money(order.advance_due)} arrive by UPI?`, message: `${orderNumber(order)} · check your UPI app for the payment before confirming. The order then goes to the kitchen.`,
    choices: [{ label: 'Yes, payment received', value: 'yes', tone: 'primary' }, { label: 'Not yet', value: null }] });
  if (!choice) return;
  await api('confirm_upi', { id: order.id });
  toast(`${orderNumber(order)} confirmed · UPI payment received`, 'success');
  queueRefresh(0);
}

// One delegated handler for every order card/row in the page.
document.addEventListener('click', event => {
  const upi = event.target.closest('[data-upi]');
  if (upi) {
    event.stopPropagation();
    const order = findOrder(upi.dataset.upi);
    if (order) run(() => confirmUpi(order))({ currentTarget: upi });
    return;
  }
  const claim = event.target.closest('[data-claim]');
  if (claim) {
    event.stopPropagation();
    const order = findOrder(claim.dataset.claim);
    if (order) run(() => claimOrder(order))({ currentTarget: claim });
    return;
  }
  const action = event.target.closest('[data-status]');
  if (action && !action.closest('#orderDialog')) {
    event.stopPropagation();
    const order = findOrder(action.dataset.order);
    if (order) run(() => requestStatus(order, action.dataset.status))({ currentTarget: action });
    return;
  }
  const opener = event.target.closest('[data-open]');
  if (opener) openOrder(opener.dataset.open).catch(report);
});
document.addEventListener('keydown', event => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('article[data-open]')) { event.preventDefault(); event.target.click(); }
});

// ---------- tickets ----------
async function refreshTickets() {
  if (!isManager()) return;
  const { tickets } = await api('ticket_list');
  $('ticketList').innerHTML = tickets.map(ticket => `<button type="button" class="adm-row" data-open="${e(ticket.order_id)}">
      <strong>${e(ticket.subject)}</strong><span>Order ${e(orderNumber({ id: ticket.order_id, daily_number: ticket.order?.daily_number }))}</span><span class="adm-badge">${e(label(ticket.status))}</span><span class="adm-muted">${e(time(ticket.updated_at || ticket.created_at))}</span></button>`).join('')
    || '<p class="adm-empty">No open tickets. Nice.</p>';
}

// ---------- delivery drivers ----------
async function loadDrivers() {
  const today = indiaDayRange(todayIST());
  state.drivers = (await api('drivers', { start: today.start, end: today.end })).drivers;
  return state.drivers;
}

async function refreshDrivers() {
  if (!isManager()) return;
  const drivers = await loadDrivers();
  const admin = adminCan('drivers');
  $('driverList').innerHTML = drivers.map(d => `<article class="adm-card adm-driver${d.active ? '' : ' is-disabled'}">
      <header><div><h3>${e(d.name)}</h3><p>${e(d.email || '')}${d.phone ? ` · <a class="adm-link" href="tel:${e(d.phone.replace(/[^0-9+]/g, ''))}">${e(d.phone)}</a>` : ''}</p></div>
        ${d.active ? (d.on_shift ? '<span class="adm-chip adm-chip-ok">On shift</span>' : '<span class="adm-chip">Off shift</span>') : '<span class="adm-chip">Disabled</span>'}</header>
      <div class="adm-driver-stats"><div><small>Active now</small><strong>${e(d.active_orders)}</strong></div><div><small>Delivered today</small><strong>${e(d.delivered)}</strong></div><div><small>Cash today</small><strong>${money(d.cash)}</strong></div></div>
      <footer>
        ${d.active ? `<span class="adm-shift" data-on="${d.on_shift}">Shift <button type="button" class="adm-switch adm-switch-sm" role="switch" aria-checked="${d.on_shift}" aria-label="${e(d.name)} on shift" data-driver-shift="${e(d.id)}"><span></span></button></span>` : ''}
        ${admin ? `<button type="button" class="adm-btn" data-driver-edit="${e(d.id)}"><i class="fa-solid fa-pen"></i> Edit</button>
        <button type="button" class="adm-btn${d.active ? ' adm-btn-danger' : ''}" data-driver-active="${e(d.id)}">${d.active ? 'Disable' : 'Enable'}</button>` : ''}
      </footer></article>`).join('')
    || `<p class="adm-empty">No drivers yet.${admin ? ' Use Add driver once they have signed up on the website.' : ''}</p>`;
}

$('driverList').addEventListener('click', event => {
  const shift = event.target.closest('[data-driver-shift]'), edit = event.target.closest('[data-driver-edit]'), active = event.target.closest('[data-driver-active]');
  const driver = id => state.drivers.find(d => d.id === id);
  if (shift) run(async () => {
    const d = driver(shift.dataset.driverShift);
    await api('driver_status', { driverId: d.id, onShift: !d.on_shift });
    toast(`${d.name} is ${d.on_shift ? 'off' : 'on'} shift`, 'success');
    await refreshDrivers();
  })({ currentTarget: shift });
  if (edit) openDriverForm(driver(edit.dataset.driverEdit));
  if (active) run(async () => {
    const d = driver(active.dataset.driverActive);
    if (d.active) {
      const choice = await ask({ title: `Disable ${d.name}?`, message: 'They lose driver access right away. Their past deliveries stay in the records.', choices: [{ label: 'Disable driver', value: 'yes', tone: 'danger' }, { label: 'Keep', value: null }] });
      if (!choice) return;
    }
    await api('driver_status', { driverId: d.id, active: !d.active });
    toast(`${d.name} ${d.active ? 'disabled' : 'enabled'}`, 'success');
    await refreshDrivers();
  })({ currentTarget: active });
});

let editingDriver = null;
function openDriverForm(driver = null) {
  editingDriver = driver;
  const form = $('driverForm');
  form.reset();
  $('driverDialogTitle').textContent = driver ? `Edit ${driver.name}` : 'Add driver';
  $('driverEmailField').hidden = $('driverEmailHelp').hidden = Boolean(driver);
  form.elements.name.value = driver?.name || '';
  form.elements.phone.value = driver?.phone || '';
  $('driverError').hidden = true;
  $('driverDialog').showModal();
  (driver ? form.elements.name : form.elements.email).focus();
}
$('addDriverBtn').onclick = () => openDriverForm();
$('driverForm').onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget, button = $('driverSave');
  if (button.disabled) return;
  button.disabled = true; $('driverError').hidden = true;
  try {
    await api('driver_save', { driverId: editingDriver?.id, email: form.elements.email.value.trim(), name: form.elements.name.value.trim(), phone: form.elements.phone.value.trim() });
    toast(editingDriver ? 'Driver updated' : 'Driver added. They can sign in to the admin page now.', 'success');
    $('driverDialog').close();
    await refreshDrivers();
  } catch (error) { $('driverError').textContent = error.message; $('driverError').hidden = false; }
  finally { button.disabled = false; }
};

// Drivers switch their own shift from the orders page.
async function loadMyShift(version) {
  const { drivers } = await api('drivers');
  if (version !== authVersion) return;
  state.me = drivers[0] || null;
  syncMyShift();
}
function syncMyShift() {
  const on = Boolean(state.me?.on_shift);
  $('shiftBox').hidden = !state.me;
  $('shiftBox').dataset.on = String(on);
  $('shiftLabel').textContent = on ? 'On shift' : 'Off shift';
  $('shiftSwitch').setAttribute('aria-checked', String(on));
}
$('shiftSwitch').onclick = run(async () => {
  if (!state.me) return;
  const onShift = !state.me.on_shift;
  await api('driver_status', { driverId: state.me.id, onShift });
  state.me.on_shift = onShift;
  syncMyShift();
  toast(onShift ? 'Shift started. You can take ready orders.' : 'Shift ended', 'success');
});

// ---------- reports ----------
const rupees = value => '₹' + Math.round(Number(value) || 0).toLocaleString('en-IN');
const compactRupees = value => { const n = Number(value) || 0; return n >= 100000 ? `₹${(n / 100000).toFixed(n >= 1000000 ? 0 : 1)}L` : n >= 1000 ? `₹${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `₹${Math.round(n)}`; };
const hourName = hour => `${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'}`;

// Rounded "nice" axis maximum so gridlines land on clean numbers.
function niceMax(value) {
  if (value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map(step => step * magnitude).find(step => step >= value);
}

// Single-series column chart: thin bars with rounded tops, recessive grid, peak labelled, hover tooltip per bar.
function columnChart({ points, format, axisFormat, title, width = 720 }) {
  width = Math.max(280, Math.round(width));
  const height = width < 520 ? 200 : 240, left = 48, right = 8, top = 22, bottom = 26;
  const max = niceMax(Math.max(0, ...points.map(point => point.value)));
  const plotW = width - left - right, plotH = height - top - bottom;
  const slot = plotW / Math.max(points.length, 1), barW = Math.max(3, Math.min(28, slot * 0.62));
  const y = value => top + plotH - (value / max) * plotH;
  const peak = points.reduce((best, point, index) => point.value > (points[best]?.value ?? -1) ? index : best, 0);
  const every = Math.ceil(points.length / 12);
  const grid = [0, 0.5, 1].map(f => `<line x1="${left}" x2="${width - right}" y1="${y(max * f)}" y2="${y(max * f)}" class="adm-grid"/><text x="${left - 6}" y="${y(max * f) + 4}" class="adm-axis" text-anchor="end">${e(axisFormat(max * f))}</text>`).join('');
  const bars = points.map((point, index) => {
    const x = left + index * slot + (slot - barW) / 2, h = Math.max(point.value ? 2 : 0, top + plotH - y(point.value));
    const r = Math.min(4, barW / 2, h);
    // Path rounds only the data end (top) and stays square on the baseline.
    const path = h ? `M${x},${top + plotH} V${top + plotH - h + r} Q${x},${top + plotH - h} ${x + r},${top + plotH - h} H${x + barW - r} Q${x + barW},${top + plotH - h} ${x + barW},${top + plotH - h + r} V${top + plotH} Z` : '';
    return `<g class="adm-bar-g" data-tip="${e(point.tip ?? `${point.label}: ${format(point.value)}`)}">
      <rect x="${left + index * slot}" y="${top}" width="${slot}" height="${plotH}" class="adm-hit"/>
      ${path ? `<path d="${path}" class="adm-col"/>` : ''}
      ${index === peak && point.value ? `<text x="${x + barW / 2}" y="${top + plotH - h - 6}" class="adm-peak" text-anchor="middle">${e(format(point.value))}</text>` : ''}
      ${index % every === 0 ? `<text x="${x + barW / 2}" y="${height - 8}" class="adm-axis" text-anchor="middle">${e(point.short ?? point.label)}</text>` : ''}
    </g>`;
  }).join('');
  return `<svg viewBox="0 0 ${width} ${height}" class="adm-chart" role="img" aria-label="${e(title)}">${grid}<line x1="${left}" x2="${width - right}" y1="${top + plotH}" y2="${top + plotH}" class="adm-baseline"/>${bars}</svg>`;
}

// Horizontal bars with direct labels: used for categories (order type, payment, dishes).
function barList(rows, format) {
  const max = Math.max(1, ...rows.map(row => row.value));
  return `<ul class="adm-bars">${rows.map(row => `<li data-tip="${e(row.tip ?? `${row.label}: ${format(row.value)}`)}"><span>${e(row.label)}</span><span class="adm-bar"><i style="width:${Math.max(2, (row.value / max) * 100)}%"></i></span><strong>${e(format(row.value))}</strong></li>`).join('')}</ul>`;
}

function tableView(headers, rows) {
  return `<details class="adm-table-view"><summary>Show as table</summary><table><thead><tr>${headers.map(h => `<th>${e(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${e(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
}

function dayList(startISO, days) {
  // India-time calendar days in the range, so days with no orders still show as zero.
  const first = new Date(Date.parse(startISO) + 5.5 * 3600000);
  return Array.from({ length: days }, (_, index) => new Date(first.getTime() + index * 86400000).toISOString().slice(0, 10));
}

document.querySelectorAll('#reportRange [data-range]').forEach(button => button.onclick = () => {
  state.reportDays = Number(button.dataset.range);
  document.querySelectorAll('#reportRange [data-range]').forEach(other => other.setAttribute('aria-selected', String(other === button)));
  refreshReports().catch(error => toast(error.message, 'error'));
});

async function refreshReports() {
  if (!isManager()) return;
  const end = indiaDayRange(todayIST()).end;
  const start = new Date(Date.parse(end) - state.reportDays * 86400000).toISOString();
  lastReport = { stats: await api('analytics', { start, end }), start };
  renderReports();
}

let lastReport = null, resizeTimer = null;
// Charts are drawn at the card's real pixel width so text stays crisp and heights stay fixed.
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.section === 'reports' && lastReport) renderReports(); }, 150);
});

function renderReports() {
  const { stats, start } = lastReport;
  const today = state.reportDays === 1;
  const bodyWidth = $('reportBody').clientWidth, twoColumns = bodyWidth >= 868;
  $('reportBody').style.gridTemplateColumns = twoColumns ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)';
  const full = bodyWidth - 34, half = twoColumns ? (bodyWidth - 14) / 2 - 34 : full;
  const kpis = [
    ['Sales', rupees(stats.sales ?? stats.revenue), 'All orders except cancelled'],
    ['Received', rupees(stats.revenue), 'Marked paid'],
    ['Orders', stats.orders, `${stats.completed} completed`],
    ['Average order', rupees(stats.avg_order ?? 0), 'Per non-cancelled order'],
    ['Cancelled', stats.cancelled, stats.orders ? `${Math.round((stats.cancelled / stats.orders) * 100)}% of orders` : '—'],
  ];
  const cards = `<div class="adm-kpis">${kpis.map(([title, value, note]) => `<div class="adm-kpi"><small>${e(title)}</small><strong>${e(value)}</strong><span>${e(note)}</span></div>`).join('')}</div>`;
  if (!stats.daily) {
    $('reportBody').innerHTML = cards + '<p class="adm-muted">Charts appear once the latest server update is installed.</p>';
    return;
  }
  const hourly = new Map(stats.hourly.map(row => [row.hour, row]));
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, orders: Number(hourly.get(hour)?.orders || 0), sales: Number(hourly.get(hour)?.sales || 0) }));
  const daily = new Map(stats.daily.map(row => [row.day, row]));
  const days = dayList(start, state.reportDays).map(day => ({ day, orders: Number(daily.get(day)?.orders || 0), sales: Number(daily.get(day)?.sales || 0) }));
  const dayLabel = day => new Date(day + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  const salesPoints = today
    ? hours.map(h => ({ label: hourName(h.hour), value: h.sales, tip: `${hourName(h.hour)} · ${rupees(h.sales)} · ${h.orders} orders` }))
    : days.map(d => ({ label: dayLabel(d.day), short: new Date(d.day + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric' }), value: d.sales, tip: `${dayLabel(d.day)} · ${rupees(d.sales)} · ${d.orders} orders` }));
  const busiest = hours.reduce((best, h) => h.orders > best.orders ? h : best, hours[0]);
  const typeNames = { delivery: 'Delivery', takeaway: 'Takeaway', dine_in: 'Dine in' };
  const payNames = { cod: 'Cash on delivery', cash: 'Cash', upi: 'UPI', whatsapp: 'WhatsApp', razorpay: 'Online' };
  $('reportBody').innerHTML = `${cards}
    <section class="adm-card adm-chart-card adm-chart-wide">
      <header><h3>${today ? 'Sales by hour today' : `Sales per day · last ${state.reportDays} days`}</h3><span class="adm-muted">Excludes cancelled orders</span></header>
      ${columnChart({ points: salesPoints, format: rupees, axisFormat: compactRupees, title: today ? 'Sales by hour' : 'Sales per day', width: full })}
      ${tableView([today ? 'Hour' : 'Day', 'Orders', 'Sales'], today ? hours.filter(h => h.orders).map(h => [hourName(h.hour), h.orders, rupees(h.sales)]) : days.map(d => [dayLabel(d.day), d.orders, rupees(d.sales)]))}
    </section>
    <section class="adm-card adm-chart-card">
      <header><h3>Busiest hours</h3><span class="adm-muted">${busiest.orders ? `Peak ${hourName(busiest.hour)} · ${busiest.orders} orders` : 'No orders yet'}</span></header>
      ${columnChart({ points: hours.map(h => ({ label: hourName(h.hour), value: h.orders, tip: `${hourName(h.hour)} · ${h.orders} orders` })), format: value => `${value}`, axisFormat: value => `${Math.round(value)}`, title: 'Orders by hour of day', width: half })}
    </section>
    <section class="adm-card adm-chart-card">
      <header><h3>Top dishes</h3><span class="adm-muted">Portions sold</span></header>
      ${stats.top_items.length ? barList(stats.top_items.map(item => ({ label: item.name, value: Number(item.quantity) })), value => `${value}`) : '<p class="adm-empty">No orders in this period.</p>'}
    </section>
    <section class="adm-card adm-chart-card">
      <header><h3>Order types</h3><span class="adm-muted">Orders · sales</span></header>
      ${stats.by_type.length ? barList(stats.by_type.map(row => ({ label: typeNames[row.key] || row.key, value: Number(row.orders), tip: `${typeNames[row.key] || row.key}: ${row.orders} orders · ${rupees(row.sales)}` })), value => `${value}`) : '<p class="adm-empty">No orders in this period.</p>'}
    </section>
    <section class="adm-card adm-chart-card">
      <header><h3>Payment methods</h3><span class="adm-muted">Orders · sales</span></header>
      ${stats.by_payment.length ? barList(stats.by_payment.map(row => ({ label: payNames[row.key] || row.key, value: Number(row.orders), tip: `${payNames[row.key] || row.key}: ${row.orders} orders · ${rupees(row.sales)}` })), value => `${value}`) : '<p class="adm-empty">No orders in this period.</p>'}
    </section>
    <p class="adm-muted adm-chart-wide">Days and hours follow India time. "Received" counts orders marked paid.</p>`;
}

// One floating tooltip for every chart mark.
(() => {
  const tip = document.createElement('div');
  tip.className = 'adm-tooltip';
  tip.hidden = true;
  document.body.append(tip);
  const body = $('reportBody');
  body.addEventListener('pointermove', event => {
    const target = event.target.closest('[data-tip]');
    body.querySelectorAll('.is-hover').forEach(node => node !== target && node.classList.remove('is-hover'));
    if (!target) { tip.hidden = true; return; }
    target.classList.add('is-hover');
    tip.textContent = target.dataset.tip;
    tip.hidden = false;
    const x = Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 8), y = Math.max(8, event.clientY - tip.offsetHeight - 12);
    tip.style.transform = `translate(${x}px, ${y}px)`;
  });
  body.addEventListener('pointerleave', () => { tip.hidden = true; body.querySelectorAll('.is-hover').forEach(node => node.classList.remove('is-hover')); });
})();

// ---------- billing ----------
const BILLING_FIELDS = ['legal_name', 'address', 'phone', 'gstin', 'fssai', 'prefix', 'sac', 'footer'];
const invoiceLink = orderId => `invoice.html?order=${encodeURIComponent(orderId)}`;

async function loadBillingSettings(version) {
  try {
    const { settings } = await api('billing_settings');
    if (version !== authVersion) return;
    state.billing = settings;
    fillBillingForm(settings);
  } catch {
    // The billing server update isn't installed yet: hide its screens rather than showing errors.
    if (version !== authVersion) return;
    state.billing = null;
  }
  const available = Boolean(state.billing);
  document.querySelector('#adminNav [data-section="billing"]').hidden = !available || !can('billing');
  $('billingSettingsCard').hidden = !available || !adminCan('money');
  if (!available && state.section === 'billing') location.hash = '#orders';
  else if (state.section === 'billing') refreshBilling().catch(error => toast(error.message, 'error'));
}

function fillBillingForm(settings) {
  const form = $('billingForm');
  BILLING_FIELDS.forEach(name => { form.elements[name].value = settings[name] ?? ''; });
  $('billingSwitch').setAttribute('aria-checked', String(Boolean(settings.enabled)));
  $('counterNotice').hidden = Boolean(settings.enabled);
  syncBillingHints();
}

function syncBillingHints() {
  const form = $('billingForm');
  const gstin = form.elements.gstin.value.trim().toUpperCase();
  const supply = placeOfSupply(gstin);
  $('gstinHelp').textContent = gstin && !GSTIN.test(gstin) ? 'A GSTIN is 15 characters, e.g. 32ABCDE1234F1Z5.'
    : gstin ? `Documents print as "Tax invoice"${supply ? `, place of supply ${supply}` : ''}.`
    : 'Without a GSTIN, documents print as "Bill", not "Tax invoice". Orders still add 5% GST, so check your GST registration with your accountant.';
  const prefix = form.elements.prefix.value.trim().toUpperCase() || 'NF', year = financialYear(todayIST());
  $('prefixPreview').textContent = `Numbers look like ${prefix}/${year}/00001 for invoices and ${prefix}C/${year}/00001 for credit notes.`;
}
$('billingForm').addEventListener('input', syncBillingHints);

function billingError(message) {
  $('billingError').textContent = message;
  $('billingError').hidden = !message;
}

async function saveBilling(enabled) {
  billingError('');
  const values = Object.fromEntries(BILLING_FIELDS.map(name => [name, $('billingForm').elements[name].value]));
  let settings;
  try { settings = normalizeBillingSettings({ ...values, enabled }); } catch (error) { billingError(error.message); throw error; }
  try {
    const result = await api('set_billing_settings', { settings });
    state.billing = result.settings;
    fillBillingForm(result.settings);
    return result.settings;
  } catch (error) { billingError(error.message); throw error; }
}

$('billingForm').onsubmit = event => {
  event.preventDefault();
  run(async () => { await saveBilling(state.billing?.enabled === true); toast('Business details saved', 'success'); })({ currentTarget: $('billingSave') });
};

$('billingSwitch').onclick = run(async () => {
  const enabled = $('billingSwitch').getAttribute('aria-checked') !== 'true';
  const choice = await ask(enabled
    ? { title: 'Start issuing invoices?', message: 'From now on, every order that is completed and paid gets the next invoice number. Issued invoices are permanent.', choices: [{ label: 'Turn on invoicing', value: 'yes' }, { label: 'Not yet', value: null }] }
    : { title: 'Stop issuing invoices?', message: "Orders finished while invoicing is off won't get an invoice automatically. You can still issue one later from the order.", choices: [{ label: 'Turn off invoicing', value: 'yes', tone: 'danger' }, { label: 'Keep invoicing on', value: null }] });
  if (!choice) return;
  const saved = await saveBilling(enabled);
  toast(saved.enabled ? 'Invoicing is on' : 'Invoicing is off', 'success');
});

function applyBillPreset(preset) {
  const { from, to } = billingRange(preset, todayIST());
  $('billFrom').value = from; $('billTo').value = to;
  document.querySelectorAll('#billRange [data-preset]').forEach(button => button.setAttribute('aria-selected', String(button.dataset.preset === preset)));
}
document.querySelectorAll('#billRange [data-preset]').forEach(button => button.onclick = () => {
  applyBillPreset(button.dataset.preset);
  state.billPage = 0;
  refreshBilling().catch(error => toast(error.message, 'error'));
});
// Editing the dates by hand means no preset is selected any more.
['billFrom', 'billTo'].forEach(id => $(id).addEventListener('change', () => document.querySelectorAll('#billRange [data-preset]').forEach(button => button.setAttribute('aria-selected', 'false'))));
$('billingFilters').onsubmit = event => { event.preventDefault(); state.billPage = 0; refreshBilling().catch(error => toast(error.message, 'error')); };
$('billPrev').onclick = run(async () => { state.billPage = Math.max(0, state.billPage - 1); await refreshBilling(); });
$('billNext').onclick = run(async () => { state.billPage++; await refreshBilling(); });

function billingQuery() {
  if (!$('billFrom').value || !$('billTo').value) applyBillPreset('month');
  const from = $('billFrom').value, to = $('billTo').value;
  if (from > to) throw new Error('"From" must be on or before "To".');
  return { start: indiaDayRange(from).start, end: indiaDayRange(to).end, search: $('billSearch').value.trim(), from, to };
}

function invoiceRow(invoice) {
  const credited = creditedTotal(invoice);
  const badge = needsCreditNote(invoice) ? '<span class="adm-badge adm-badge-cancelled">Refunded · needs credit note</span>'
    : credited ? `<span class="adm-badge">Credited ${e(rupees2(credited))}</span>` : '<span></span>';
  return `<div class="adm-invoice">
    <button type="button" class="adm-row" data-open="${e(invoice.order_id)}"><strong>${e(invoice.invoice_no)}</strong><span>${e(invoice.buyer?.name || 'Walk-in customer')} <small class="adm-muted">· ${e(billDate(invoice.issued_at))}</small></span>${badge}<strong>${e(rupees2(invoice.total))}</strong></button>
    <a class="adm-icon-btn" href="${e(invoiceLink(invoice.order_id))}" target="_blank" rel="noopener" title="Print invoice" aria-label="Print invoice ${e(invoice.invoice_no)}"><i class="fa-solid fa-print"></i></a>
  </div>`;
}

async function refreshBilling() {
  if (!isManager()) return;
  const query = billingQuery();
  const { invoices, count, summary } = await api('invoices', { start: query.start, end: query.end, search: query.search, page: state.billPage });
  const off = !state.billing?.enabled;
  $('billingNotice').hidden = !off;
  $('billingNotice').innerHTML = off ? (adminCan('money')
    ? 'Invoicing is off. Fill in your business details and turn it on in <a class="adm-link" href="#settings">Settings</a>.'
    : 'Invoicing is off. An admin can turn it on in Settings.') : '';
  const gst = Number(summary.cgst) + Number(summary.sgst), creditGst = Number(summary.credit_cgst) + Number(summary.credit_sgst);
  const kpis = [
    ['Invoiced', rupees2(summary.total), `${summary.invoices} invoice${summary.invoices === 1 ? '' : 's'}`],
    ['Taxable value', rupees2(summary.taxable), 'Food before GST'],
    ['GST collected', rupees2(gst), `CGST ${rupees2(summary.cgst)} · SGST ${rupees2(summary.sgst)}`],
    ['Credit notes', rupees2(summary.credit_total), `${summary.credit_notes} issued · GST ${rupees2(creditGst)}`],
    ['Net', rupees2(Number(summary.total) - Number(summary.credit_total)), 'Invoiced minus credit notes'],
  ];
  $('billingSummary').innerHTML = kpis.map(([title, value, note]) => `<div class="adm-kpi"><small>${e(title)}</small><strong>${e(value)}</strong><span>${e(note)}</span></div>`).join('');
  $('invoiceList').innerHTML = invoices.map(invoiceRow).join('') || `<p class="adm-empty">${query.search ? 'No invoice number matches in this period.' : 'No invoices in this period.'}</p>`;
  $('billPrev').disabled = state.billPage === 0;
  $('billNext').disabled = (state.billPage + 1) * 30 >= count;
  $('billPage').textContent = `${count} invoice${count === 1 ? '' : 's'} · page ${state.billPage + 1}`;
}

$('billExport').onclick = run(async () => {
  const query = billingQuery();
  const { invoices, count } = await api('invoices', { start: query.start, end: query.end, search: query.search, export: true });
  if (!invoices.length) { toast('No invoices to export in this period.'); return; }
  if (count > invoices.length) toast(`Exported the latest ${invoices.length} of ${count} invoices. Choose a shorter period for the rest.`, 'error');
  // Byte-order mark so Excel opens the file as UTF-8 (customer names aren't always ASCII).
  const url = URL.createObjectURL(new Blob(['﻿' + invoicesCSV(invoices)], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `invoices-${query.from}-to-${query.to}.csv` });
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function invoiceBlock(order, invoice) {
  if (!isManager()) return '';
  if (invoice) return `<section class="adm-detail-block"><h3>Invoice</h3>
    <p><strong>${e(invoice.invoice_no)}</strong></p>
    <div class="adm-head-actions"><a class="adm-btn" href="${e(invoiceLink(order.id))}" target="_blank" rel="noopener"><i class="fa-solid fa-print"></i> Print invoice</a>${adminCan('money') ? '<button type="button" class="adm-btn" id="creditBtn"><i class="fa-solid fa-file-circle-minus"></i> Reduce bill</button>' : ''}</div></section>`;
  if (!state.billing?.enabled || order.order_status === 'cancelled') return '';
  if (order.order_status === 'completed' && order.payment_status === 'paid') return `<section class="adm-detail-block"><h3>Invoice</h3>
    <p class="adm-muted">This order finished before invoicing was turned on.</p>
    <div><button type="button" class="adm-btn adm-btn-primary" id="issueInvoiceBtn"><i class="fa-solid fa-file-invoice"></i> Issue invoice</button></div></section>`;
  return '<p class="adm-muted adm-invoice-hint"><i class="fa-solid fa-file-invoice"></i> The invoice is issued automatically once this order is completed and paid.</p>';
}

// ---------- online refunds ----------
const REFUND_BADGE = { requested: 'new', pending: 'preparing', processed: 'completed', failed: 'cancelled' };
const REFUND_LABEL = { requested: 'Confirming', pending: 'On its way', processed: 'Refunded', failed: 'Failed' };
const paise = value => rupees2(Number(value) / 100);

function refundBlock(order, payment, refunds) {
  const summary = refundSummary(payment, refunds);
  if (!isManager() || !summary) return '';
  const rows = refunds.map(refund => `<li><span><span class="adm-badge adm-badge-${e(REFUND_BADGE[refund.status])}">${e(REFUND_LABEL[refund.status])}</span> ${e(refund.reason)}${refund.failure_reason ? `<br><small class="adm-muted">${e(refund.failure_reason)}</small>` : ''}</span><strong>${e(paise(refund.amount_paise))}</strong></li>`).join('');
  const button = adminCan('money') && (summary.remaining > 0 || summary.confirming) ? '<div><button type="button" class="adm-btn" id="refundBtn"><i class="fa-solid fa-rotate-left"></i> Refund</button></div>' : '';
  return `<section class="adm-detail-block"><h3>Online payment</h3>
    <p class="adm-muted">Paid ${e(paise(summary.paid))} · refunded ${e(paise(summary.refunded))}${summary.remaining ? ` · ${e(paise(summary.remaining))} refundable` : ''}</p>
    ${rows ? `<ul class="adm-items">${rows}</ul>` : ''}${button}</section>`;
}

// requestId is the idempotency key: it is kept (and the form locked) while Razorpay hasn't confirmed an attempt,
// so pressing Refund again retries the same refund instead of starting a second one.
let refundTarget = null;
function openRefund(order, payment, refunds) {
  const pending = refunds.find(refund => refund.status === 'requested');
  const summary = refundSummary(payment, refunds);
  refundTarget = { order, remaining: summary.remaining, requestId: pending?.request_id || crypto.randomUUID() };
  const form = $('refundForm');
  form.reset();
  $('refundTitle').textContent = `Refund ${orderNumber(order)}`;
  $('refundInfo').textContent = `Paid online ${paise(summary.paid)} · refunded ${paise(summary.refunded)} · up to ${paise(summary.remaining)} can be refunded.`;
  form.elements.amount.max = (summary.remaining / 100).toFixed(2);
  form.elements.amount.value = ((pending ? pending.amount_paise : summary.remaining) / 100).toFixed(2);
  if (pending) form.elements.reason.value = pending.reason;
  lockRefund(Boolean(pending));
  $('refundError').textContent = pending ? 'An earlier refund was not confirmed by Razorpay. Press Refund to retry it safely.' : '';
  $('refundError').hidden = !pending;
  $('refundDialog').showModal();
  if (!pending) form.elements.reason.focus();
}
function lockRefund(locked) {
  const form = $('refundForm');
  form.elements.amount.readOnly = locked;
  form.elements.reason.readOnly = locked;
  form.querySelector('[data-full]').disabled = locked;
}
$('refundForm').querySelector('[data-full]').onclick = () => { $('refundForm').elements.amount.value = (refundTarget.remaining / 100).toFixed(2); };

$('refundForm').onsubmit = async event => {
  event.preventDefault();
  const button = $('refundSave');
  if (button.disabled || !refundTarget) return;
  const form = event.currentTarget, amount = Number(form.elements.amount.value), reason = form.elements.reason.value.trim();
  const fail = message => { $('refundError').textContent = message; $('refundError').hidden = false; };
  const locked = form.elements.amount.readOnly;
  if (!locked && (!(amount > 0) || Math.round(amount * 100) > refundTarget.remaining)) return fail(`Enter an amount from ₹0.01 to ${paise(refundTarget.remaining)}.`);
  if (reason.length < 3) return fail('Give a short reason (at least 3 characters).');
  button.disabled = true;
  try {
    const { refund } = await api('refund', { id: refundTarget.order.id, requestId: refundTarget.requestId, amount, reason });
    $('refundDialog').close();
    toast(refund.status === 'failed' ? 'Razorpay reported this refund as failed' : `Refund of ${rupees2(amount)} sent to Razorpay`, refund.status === 'failed' ? 'error' : 'success');
  } catch (error) {
    fail(error.message);
    // Keep the same request only if the server holds it unconfirmed; otherwise a corrected retry is a new request.
    const { refunds } = await api('detail', { id: refundTarget.order.id }).catch(() => ({ refunds: [] }));
    const held = refunds?.find(refund => refund.request_id === refundTarget.requestId && refund.status === 'requested');
    lockRefund(Boolean(held));
    if (!held) refundTarget.requestId = crypto.randomUUID();
  } finally {
    button.disabled = false;
    if (state.detailId === refundTarget.order.id) refreshDetail().catch(() => {});
  }
};

let creditTarget = null;
async function openCreditNote(orderId) {
  const { invoice } = await api('invoice', { id: orderId });
  const credited = creditedTotal(invoice), remaining = Math.round((Number(invoice.total) - credited) * 100) / 100;
  if (remaining <= 0) { toast('This bill has already been reduced to zero.'); return; }
  creditTarget = { invoice, remaining, orderId };
  const form = $('creditForm');
  form.reset();
  $('creditTitle').textContent = `Reduce bill ${invoice.invoice_no}`;
  $('creditInfo').textContent = `Bill total ${rupees2(invoice.total)} · already reduced by ${rupees2(credited)} · can be reduced by up to ${rupees2(remaining)}.`;
  form.elements.amount.max = remaining.toFixed(2);
  form.elements.amount.value = remaining.toFixed(2);
  $('creditError').hidden = true;
  $('creditDialog').showModal();
  form.elements.reason.focus();
}

$('creditForm').onsubmit = async event => {
  event.preventDefault();
  const button = $('creditSave');
  if (button.disabled || !creditTarget) return;
  const form = event.currentTarget, amount = Number(form.elements.amount.value), reason = form.elements.reason.value.trim();
  const fail = message => { $('creditError').textContent = message; $('creditError').hidden = false; };
  if (!(amount > 0) || amount > creditTarget.remaining) return fail(`Enter an amount from ₹0.01 to ${rupees2(creditTarget.remaining)}.`);
  if (reason.length < 3) return fail('Give a short reason (at least 3 characters).');
  button.disabled = true;
  try {
    await api('credit_note', { invoiceId: creditTarget.invoice.id, amount, reason });
    $('creditDialog').close();
    toast('Bill reduced (credit note issued)', 'success');
    if (state.section === 'billing') refreshBilling().catch(error => toast(error.message, 'error'));
  } catch (error) { fail(error.message); }
  finally { button.disabled = false; }
};

// ---------- settings ----------
$('codSwitch').onclick = run(async () => {
  const enabled = $('codSwitch').getAttribute('aria-checked') !== 'true';
  const result = await api('set_cod', { enabled });
  $('codSwitch').setAttribute('aria-checked', String(result.codEnabled));
  toast(result.codEnabled ? 'Cash on delivery turned on' : 'Cash on delivery turned off', 'success');
});

$('stockTagSwitch').onclick = run(async () => {
  const enabled = $('stockTagSwitch').getAttribute('aria-checked') !== 'true';
  const result = await api('set_stock_tag', { enabled });
  $('stockTagSwitch').setAttribute('aria-checked', String(result.stockTag));
  toast(result.stockTag ? '"Representative image" tag shown on the menu' : '"Representative image" tag hidden on the menu', 'success');
});

// Online ordering: Auto (opening hours) / Open now / Closed now.
function showOrderingMode(mode) {
  const current = ['auto', 'open', 'closed'].includes(mode) ? mode : 'auto';
  state.orderingMode = current;
  document.querySelectorAll('#orderingMode [data-mode]').forEach(button => button.setAttribute('aria-checked', String(button.dataset.mode === current)));
  const status = shopStatus(current);
  $('orderingStatus').textContent = status.open ? `Taking online orders now${current === 'auto' ? ` · until ${CLOSES_AT}` : ' (manual)'}` : `Not taking online orders${current === 'auto' ? ` · opens ${OPENS_AT}` : ' (manual)'}`;
  $('orderingStatus').classList.toggle('is-open', status.open);
}
document.querySelectorAll('#orderingMode [data-mode]').forEach(button => button.onclick = run(async () => {
  const mode = button.dataset.mode;
  if (mode === state.orderingMode) return;
  if (mode === 'closed') {
    const choice = await ask({ title: 'Stop online orders?', message: 'The menu stays visible but customers cannot order until you switch back to Auto or Open now.', choices: [{ label: 'Close online ordering', value: 'yes', tone: 'danger' }, { label: 'Keep taking orders', value: null }] });
    if (!choice) return;
  }
  const result = await api('set_ordering_mode', { mode });
  showOrderingMode(result.orderingMode);
  toast(mode === 'auto' ? 'Online ordering follows opening hours' : mode === 'open' ? 'Online ordering open now' : 'Online ordering closed', 'success');
}));
setInterval(() => { if (state.orderingMode) showOrderingMode(state.orderingMode); }, 60000);

$('deliverySwitch').onclick = run(async () => {
  const enabled = $('deliverySwitch').getAttribute('aria-checked') !== 'true';
  if (!enabled) {
    const choice = await ask({ title: 'Pause home delivery?', message: 'Customers will only be able to order takeaway or dine in until you turn it back on.', choices: [{ label: 'Pause delivery', value: 'yes', tone: 'danger' }, { label: 'Keep delivery on', value: null }] });
    if (!choice) return;
  }
  const result = await api('set_delivery', { enabled });
  $('deliverySwitch').setAttribute('aria-checked', String(result.deliveryEnabled));
  toast(result.deliveryEnabled ? 'Home delivery is on' : 'Home delivery paused', 'success');
});

// Pay before confirming, partial payment and the UPI details customers pay to.
function showPaymentRules({ prepayRequired = false, partialPayment = false, advancePercent = 50, upiId = '', upiName = '' } = {}) {
  $('prepayRequired').checked = prepayRequired === true;
  $('partialPayment').checked = partialPayment === true;
  $('partialPayment').disabled = !$('prepayRequired').checked;
  $('advancePercent').value = String(advancePercent);
  $('upiId').value = upiId || '';
  $('upiName').value = upiName || '';
}
$('prepayRequired').addEventListener('change', () => { $('partialPayment').disabled = !$('prepayRequired').checked; if (!$('prepayRequired').checked) $('partialPayment').checked = false; });
$('paymentRulesForm').addEventListener('submit', run(async event => {
  event.preventDefault();
  const result = await api('set_payment_rules', { prepayRequired: $('prepayRequired').checked, partialPayment: $('partialPayment').checked, advancePercent: Number($('advancePercent').value), upiId: $('upiId').value, upiName: $('upiName').value });
  Object.assign(state.config, result);
  showPaymentRules(result);
  toast(result.prepayRequired ? `Payment required before confirming${result.partialPayment ? ` · ${result.advancePercent}% advance allowed` : ''}` : 'Orders confirm without payment, as before', 'success');
}));

// Delivery range (km by road) and price per km.
function showDeliveryPricing({ deliveryMaxKm = 6, deliveryPerKm = 20 } = {}) {
  $('deliveryMaxKm').value = String(deliveryMaxKm);
  $('deliveryPerKm').value = String(deliveryPerKm);
}
$('deliveryPricingForm').addEventListener('submit', run(async event => {
  event.preventDefault();
  const result = await api('set_delivery_pricing', { maxKm: Number($('deliveryMaxKm').value), perKm: Number($('deliveryPerKm').value) });
  Object.assign(state.config, result);
  showDeliveryPricing(result);
  toast(`Delivery: within ${result.deliveryMaxKm} km · ₹${result.deliveryPerKm} per km`, 'success');
}));

// Website theme every customer sees (Light / Ivory / Dark).
function showSiteTheme(theme) {
  const current = ['light', 'ivory', 'dark'].includes(theme) ? theme : 'ivory';
  document.querySelectorAll('#siteThemePicker [data-site-theme]').forEach(button => {
    button.setAttribute('aria-checked', String(button.dataset.siteTheme === current));
  });
}
document.querySelectorAll('#siteThemePicker [data-site-theme]').forEach(button => {
  button.onclick = run(async () => {
    if (button.getAttribute('aria-checked') === 'true') return;
    const result = await api('set_site_theme', { theme: button.dataset.siteTheme });
    showSiteTheme(result.siteTheme);
    const names = { light: 'Light', ivory: 'Ivory', dark: 'Dark' };
    toast(`Website theme set to ${names[result.siteTheme] || result.siteTheme}`, 'success');
  });
});

// Website UI every customer gets: Modern (current site) or Classic (pre-redesign snapshot).
function showSiteUi(ui) {
  const current = ui === 'classic' ? 'classic' : 'modern';
  document.querySelectorAll('#siteUiPicker [data-site-ui]').forEach(button => {
    button.setAttribute('aria-checked', String(button.dataset.siteUi === current));
  });
}
document.querySelectorAll('#siteUiPicker [data-site-ui]').forEach(button => {
  button.onclick = run(async () => {
    if (button.getAttribute('aria-checked') === 'true') return;
    const result = await api('set_site_ui', { ui: button.dataset.siteUi });
    showSiteUi(result.siteUi);
    toast(`Website UI set to ${result.siteUi === 'classic' ? 'Classic' : 'Modern'}`, 'success');
  });
});

// Welcome splash every customer gets: Classic (the 28 Oct 2026 splash), Modern (the remaster) or
// Modern Alt (the dark serif version).
const SPLASH_STYLE_NAMES = { classic: 'Classic', modern: 'Modern', 'modern-alt': 'Modern Alt' };
function showSplashStyle(style) {
  const current = SPLASH_STYLE_NAMES[style] ? style : 'classic';
  document.querySelectorAll('#splashStylePicker [data-splash-style]').forEach(button => {
    button.setAttribute('aria-checked', String(button.dataset.splashStyle === current));
  });
}
document.querySelectorAll('#splashStylePicker [data-splash-style]').forEach(button => {
  button.onclick = run(async () => {
    if (button.getAttribute('aria-checked') === 'true') return;
    const result = await api('set_splash_style', { style: button.dataset.splashStyle });
    showSplashStyle(result.splashStyle);
    toast(`Welcome splash set to ${SPLASH_STYLE_NAMES[result.splashStyle] || 'Classic'}`, 'success');
  });
});

// Website layout: one scrolling page, or a separate page per tab.
function showSitePages(pages) {
  const current = pages === 'multi' ? 'multi' : 'single';
  document.querySelectorAll('#sitePagesPicker [data-site-pages]').forEach(button => {
    button.setAttribute('aria-checked', String(button.dataset.sitePages === current));
  });
}
document.querySelectorAll('#sitePagesPicker [data-site-pages]').forEach(button => {
  button.onclick = run(async () => {
    if (button.getAttribute('aria-checked') === 'true') return;
    const result = await api('set_site_pages', { pages: button.dataset.sitePages });
    showSitePages(result.sitePages);
    toast(`Website set to ${result.sitePages === 'multi' ? 'multi page' : 'single page'}`, 'success');
  });
});

// ---------- owner ----------
// Max's panel: what restaurant admins can use, and who is on the team.
const ACCESS_ITEMS = [
  ['counter', 'Counter', 'Counter billing and the end-of-day cash count.'],
  ['tickets', 'Tickets', 'Customer support tickets.'],
  ['drivers', 'Drivers', 'Delivery drivers: adding, disabling and the driver report.'],
  ['reports', 'Reports', 'Sales and order reports.'],
  ['billing', 'Billing', 'The invoice list and exports.'],
  ['menu', 'Menu editing', 'Adding, editing, pricing and removing dishes and categories.'],
  ['stock', 'Stock', 'Marking dishes in or out of stock (works even with Menu editing off).'],
  ['operations', 'Ordering settings', 'Online ordering (open/closed), cash on delivery and home delivery.'],
  ['design', 'Website design', 'Theme, Website UI, Pages, Welcome splash, the representative-image tag and the gallery.'],
  ['money', 'Money settings', 'Invoice/GST settings, refunds and Reduce bill.'],
];
const ROLE_NAME = { owner: 'Owner', admin: 'Admin', staff: 'Staff', kitchen: 'Kitchen', delivery: 'Delivery' };

function renderAccess() {
  const access = state.config.adminAccess || {};
  $('accessList').innerHTML = ACCESS_ITEMS.map(([key, name, help]) => `<div class="adm-access-row">
      <div><strong>${e(name)}</strong><small>${e(help)}</small></div>
      <button type="button" class="adm-switch" role="switch" aria-checked="${access[key] === true}" aria-label="${e(name)} for restaurant admins" data-access="${key}"><span></span></button>
    </div>`).join('');
}
$('accessList').addEventListener('click', run(async event => {
  const button = event.target.closest('[data-access]');
  if (!button) return;
  const key = button.dataset.access;
  const next = { ...(state.config.adminAccess || {}), [key]: button.getAttribute('aria-checked') !== 'true' };
  const result = await api('set_admin_access', { access: next });
  state.config.adminAccess = result.adminAccess;
  renderAccess();
  const name = ACCESS_ITEMS.find(item => item[0] === key)?.[1] || key;
  toast(`${name} ${result.adminAccess[key] ? 'on' : 'off'} for restaurant admins`, 'success');
}));

function renderTeam(team) {
  $('teamList').innerHTML = team.length ? team.map(member => {
    const locked = member.role === 'owner' || member.role === 'delivery';
    return `<div class="adm-team-row">
      <div><strong>${e(member.email || 'Unknown account')}</strong> <span class="adm-chip">${e(ROLE_NAME[member.role] || member.role)}</span></div>
      ${locked ? `<small class="adm-muted">${member.role === 'owner' ? 'You' : 'Managed in Drivers'}</small>` : `<div class="adm-team-actions">
        <select aria-label="Role for ${e(member.email)}" data-team-email="${e(member.email)}">${['admin', 'staff', 'kitchen'].map(role => `<option value="${role}"${role === member.role ? ' selected' : ''}>${ROLE_NAME[role]}</option>`).join('')}</select>
        <button type="button" class="adm-btn adm-btn-ghost" data-team-remove="${e(member.email)}">Remove</button>
      </div>`}
    </div>`;
  }).join('') : '<p class="adm-muted">No one yet.</p>';
}
async function refreshOwner() {
  renderAccess();
  renderTeam((await api('team')).team || []);
}
$('teamForm').addEventListener('submit', run(async event => {
  event.preventDefault();
  const email = $('teamEmail').value.trim();
  const role = $('teamRole').value;
  const result = await api('set_team_role', { email, role });
  renderTeam(result.team || []);
  $('teamEmail').value = '';
  toast(`${email} is now ${ROLE_NAME[role]}`, 'success');
}));
$('teamList').addEventListener('change', run(async event => {
  const select = event.target.closest('[data-team-email]');
  if (!select) return;
  const result = await api('set_team_role', { email: select.dataset.teamEmail, role: select.value });
  renderTeam(result.team || []);
  toast(`${select.dataset.teamEmail} is now ${ROLE_NAME[select.value]}`, 'success');
}));
$('teamList').addEventListener('click', run(async event => {
  const button = event.target.closest('[data-team-remove]');
  if (!button) return;
  const email = button.dataset.teamRemove;
  const choice = await ask({ title: `Remove ${email}?`, message: 'They keep their customer account but lose access to this console.', choices: [{ label: 'Remove', value: 'yes', tone: 'danger' }, { label: 'Keep', value: null }] });
  if (!choice) return;
  const result = await api('set_team_role', { email, role: 'none' });
  renderTeam(result.team || []);
  toast(`${email} removed from the team`, 'success');
}));

// ---------- dialogs ----------
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => dialog.close()));
  // Click on the backdrop closes the drawer.
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
});

const menuAdmin = createMenuAdmin({ supabase, toast, run, api, isAdmin: () => adminCan('menu') || adminCan('stock'), canEdit: () => adminCan('menu') });
const cashCount = createCashCount({ api, toast, run, ask, todayIST });
const galleryAdmin = createGalleryAdmin({ supabase, toast, run, ask });
const twoStep = createTwoStep({ supabase, toast, run, ask });
const printerSettings = createPrinterSettings({ printer, toast, run, testPrint });
const counter = createCounter({ supabase, api, toast, run, ask, billingEnabled: () => state.billing?.enabled === true,
  sendToKitchen: order => requestStatus(order, 'preparing'), printParts,
  takeawayLabel: async order => order.order_type === 'takeaway' ? whereName(await billOrder(order)) : '',
  offline: { store, outbox, userId: () => state.userId, isOffline: () => net.offline, setOffline, flush: flushOutbox } });

// ---------- boot ----------
if (isSupabaseConfigured) {
  supabase.auth.getSession().then(({ data }) => evaluateSession(data.session));
  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase advises against awaiting inside this callback. Token refreshes need no re-check,
    // except when the console started offline on an expired token: that refresh means we're back.
    if (event === 'TOKEN_REFRESHED' && !net.sessionless) return;
    if (event === 'SIGNED_OUT') forgetOfflineCopy();
    setTimeout(() => evaluateSession(session), 0);
  });
  // Cache the console itself so it opens without internet (production builds only).
  if ('serviceWorker' in navigator && import.meta.env.PROD) {
    // The worker only keeps the customer site by default; ask it for the console's files too.
    // Devices upgrading from the old worker answer through it first, so ask again once the new
    // one takes over (already-cached files are skipped, so asking twice costs nothing).
    const askToCache = () => navigator.serviceWorker.ready
      .then(registration => new Promise(resolve => {
        const channel = new MessageChannel();
        channel.port1.onmessage = resolve;
        registration.active?.postMessage({ type: 'cache-groups', groups: ['admin', 'invoice'] }, [channel.port2]);
        setTimeout(resolve, 20000); // an old worker never replies
      }))
      .then(checkOfflineReady)
      .catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', askToCache);
    navigator.serviceWorker.register('./sw.js').then(askToCache).catch(() => {});
  }

} else {
  evaluateSession(null);
}
