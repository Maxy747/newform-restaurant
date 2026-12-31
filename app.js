import { isSupabaseConfigured, supabase } from './supabaseClient.js';
import { createOrdering } from './orders.js';
import { escapeHTML, money, OPENS_AT } from './oms-policy.js';
import { createCategories } from './categories.js';
import { searchMenu } from './menu-search.js';
import { pairsWith } from './pairings.js';
import { createSpecials } from './specials.js';
import { createFeaturedSelector, featuredPrice } from './featured-dish.js';
import { STORY_FOR_HASH, setupStories } from './about-stories.js';

const arrivedAt = location.hash; // the page a shared link asked for (syncSitePages)

// Always open at the top: stop the browser restoring the old scroll position on
// refresh, and drop a leftover #section from the address so it can't jump there.
// Story pages keep theirs: it is the page's own address.
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
if (location.hash && !STORY_FOR_HASH[location.hash]) history.replaceState(history.state, '', location.pathname + location.search);
window.scrollTo({ top: 0, behavior: 'instant' });

// Default Menu Dataset extracted directly from Newform Multi Cuisine Restaurant Menu Cards
const DEFAULT_MENU = [
  // --- MANDHI & RICE ---
  {
    id: "m1",
    name: "Chicken Mandhi",
    category: "mandhi",
    diet: "non-veg",
    tag: "Bestseller",
    description: "Authentic Arabian spiced basmati rice slow cooked with juicy tender chicken.",
    image: "assets/mandhi.png",
    portionType: "multi",
    prices: { quarter: 240, half: 420, full: 740 }
  },
  {
    id: "m2",
    name: "Alfaham Chicken Mandhi",
    category: "mandhi",
    diet: "non-veg",
    tag: "Chef Special",
    description: "Charcoal grilled Alfaham chicken served over flavorful Mandhi rice.",
    image: "assets/mandhi.png",
    portionType: "multi",
    prices: { quarter: 260, half: 500, full: 950 }
  },
  {
    id: "m3",
    name: "Shawaya Chicken Mandhi",
    category: "mandhi",
    diet: "non-veg",
    tag: "",
    description: "Rotisserie grilled Shawaya chicken paired with aromatic Mandhi rice.",
    image: "assets/mandhi.png",
    portionType: "multi",
    prices: { quarter: 260, half: 500, full: 950 }
  },
  {
    id: "m4",
    name: "Beef Ribs Mandhi",
    category: "mandhi",
    diet: "non-veg",
    tag: "Special",
    description: "Succulent braised beef ribs served on bed of aromatic Mandhi rice.",
    image: "assets/mandhi.png",
    portionType: "multi",
    prices: { quarter: 260, half: 500, full: 950 }
  },
  {
    id: "m5",
    name: "Pothinkal Mandhi (2 Persons)",
    category: "mandhi",
    diet: "non-veg",
    tag: "House Special",
    description: "Special Kerala style buffalo leg roast Mandhi cooked for two.",
    image: "assets/mandhi.png",
    portionType: "single",
    price: 900
  },

  // --- BROAST / ALFAHAM / TANDOOR ---
  {
    id: "a1",
    name: "Alfaham Chicken",
    category: "broast_alfaham",
    diet: "non-veg",
    tag: "Bestseller",
    description: "Traditional Arabian charcoal grilled chicken with toum garlic sauce.",
    image: "assets/alfaham.png",
    portionType: "multi",
    prices: { quarter: 140, half: 280, full: 550 }
  },
  {
    id: "a2",
    name: "Peri Peri Alfaham",
    category: "broast_alfaham",
    diet: "non-veg",
    tag: "Spicy",
    description: "Fiery African bird eye chili marinated grilled chicken.",
    image: "assets/alfaham.png",
    portionType: "multi",
    prices: { quarter: 150, half: 300, full: 580 }
  },

  // --- BEEF SPECIALS ---
  {
    id: "b1",
    name: "Beef Fry (Ularthiyathu)",
    category: "beef",
    diet: "non-veg",
    tag: "Bestseller",
    description: "Authentic Wayanad style beef fry cooked with coconut chips & curry leaves.",
    image: "assets/beeffry.png",
    portionType: "single",
    price: 140
  },
  {
    id: "b2",
    name: "Beef Chilly",
    category: "beef",
    diet: "non-veg",
    tag: "Spicy",
    description: "Wok tossed beef slices with capsicum, onion & dark soy chili glaze.",
    image: "assets/beeffry.png",
    portionType: "single",
    price: 160
  },

  // --- CHICKEN CURRIES & CHINESE ---
  {
    id: "c1",
    name: "Butter Chicken",
    category: "chicken",
    diet: "non-veg",
    tag: "Popular",
    description: "Rich buttery tomato cream gravy with tandoori chicken tikka.",
    image: "assets/hero.png",
    portionType: "multi",
    prices: { quarter: 260, half: 400, full: 600 }
  },

  // --- SEAFOOD & PRAWNS ---
  {
    id: "s1",
    name: "Prawns Varattu",
    category: "seafood",
    diet: "non-veg",
    tag: "Bestseller",
    description: "Kerala style dry spicy prawn roast with coconut chips.",
    image: "assets/beeffry.png",
    portionType: "single",
    price: 300
  },

  // --- VEGETARIAN ---
  {
    id: "v1",
    name: "Paneer Butter Masala",
    category: "veg",
    diet: "veg",
    tag: "Bestseller",
    description: "Cottage cheese cubes simmered in rich creamy tomato butter gravy.",
    image: "assets/hero.png",
    portionType: "single",
    price: 220
  }
];

// App State Management
let menuItems = [];
let menuLoaded = false; // until then the menu shows the loading placeholders from index.html
let cart = [];
let activeCategory = 'all';
const selectSpecials = createSpecials();
let featuredStorage;
try { featuredStorage = window.localStorage; } catch {}
const featuredDish = createFeaturedSelector({ specials: selectSpecials, storage: featuredStorage });
let activeDiet = 'non-veg';
let searchQuery = '';
let selectedPortions = {};
let currentSession = null;
let lastScrollY = 0;
let lastClearedCart = null;
let ctaCompactTimer = null, lastCtaCount = -1;
const ordering = createOrdering({
  getSession: () => currentSession,
  getCart: () => cart,
  totals: () => calculateCartTotals(),
  toast: (message, tone) => showToast(message, tone),
  closeAll: () => closeAllModals(),
  onPlaced: () => { cart = []; lastClearedCart = null; saveCartData(); updateCartBadge(); renderMenu(); closeCart(); },
  onStaffChange: (isStaff, siteTheme, stockTag, siteUi, splashStyle, sitePages) => { syncSiteUi(siteUi); syncSitePages(sitePages); syncSplashStyle(splashStyle); syncStaffTheme(isStaff, siteTheme); syncStockTag(stockTag); }
});

// LocalStorage Keys
const categories = createCategories({
  client: isSupabaseConfigured ? supabase : null,
  onSelect: category => { activeCategory = category; renderMenu(true); }
});

const CART_STORAGE_KEY = 'newform_cart_v1';
const THEME_STORAGE_KEY = 'newform_theme_v1';

// Theme Management Functions
// Customers get the website theme an admin picks (Settings -> Website theme), cached in
// SITE_THEME_CACHE_KEY so the next visit paints in it straight away. Staff can cycle
// Light -> Ivory -> Dark for themselves on the website (THEME_STORAGE_KEY); the admin console
// keeps its own choice under a different key, so the two don't change each other. Ivory is the light layout with a warm ivory/coffee palette
// (data-palette="ivory"), so it never picks up dark-theme rules.
let staffThemeEnabled = false;
const STAFF_THEMES = ['light', 'ivory', 'dark'];
const SITE_THEME_CACHE_KEY = 'newform_site_theme_v1';
let siteTheme = (() => {
  try {
    const cached = localStorage.getItem(SITE_THEME_CACHE_KEY);
    return STAFF_THEMES.includes(cached) ? cached : 'ivory';
  } catch { return 'ivory'; }
})();
const THEME_ICONS = { light: 'fa-solid fa-sun', ivory: 'fa-solid fa-mug-hot', dark: 'fa-solid fa-moon' };
// Phone browser bar / status bar colour for each theme (the <meta name="theme-color"> tag).
const THEME_BAR_COLORS = { light: '#f8f9fa', ivory: '#f2efe7', dark: '#050505' };
const THEME_LABELS = { light: 'Light', ivory: 'Ivory', dark: 'Dark' };

function readSavedTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return STAFF_THEMES.includes(saved) ? saved : 'ivory';
  } catch { return 'ivory'; }
}

function currentTheme() {
  const root = document.documentElement;
  if (root.dataset.palette === 'ivory') return 'ivory';
  return root.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function initTheme() {
  applyTheme(siteTheme);
}

function applyTheme(theme) {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
  if (theme === 'ivory') root.dataset.palette = 'ivory';
  else delete root.dataset.palette;
  const themeIcon = document.getElementById('themeIcon');
  if (themeIcon) themeIcon.className = THEME_ICONS[theme] || THEME_ICONS.light;
  const bar = document.querySelector('meta[name="theme-color"]');
  if (bar) bar.content = THEME_BAR_COLORS[theme] || THEME_BAR_COLORS.ivory;
  const toggle = document.getElementById('themeToggleBtn');
  if (toggle) toggle.title = `Theme: ${THEME_LABELS[theme] || 'Light'} (tap to change)`;
}

function setTheme(theme) {
  applyTheme(theme);
  try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* storage blocked */ }
}

function syncStaffTheme(isStaff, nextSiteTheme) {
  if (STAFF_THEMES.includes(nextSiteTheme) && nextSiteTheme !== siteTheme) {
    siteTheme = nextSiteTheme;
    try { localStorage.setItem(SITE_THEME_CACHE_KEY, siteTheme); } catch { /* storage blocked */ }
  }
  staffThemeEnabled = isStaff;
  const toggle = document.getElementById('themeToggleBtn');
  if (toggle) toggle.hidden = !isStaff;
  applyTheme(isStaff ? readSavedTheme() : siteTheme);
}

function toggleTheme() {
  if (!staffThemeEnabled) return;
  const newTheme = STAFF_THEMES[(STAFF_THEMES.indexOf(currentTheme()) + 1) % STAFF_THEMES.length];
  const root = document.documentElement;

  // Per-element transitions fade at different speeds while gradients snap, so
  // switch them off and cross-fade the whole page as one GPU snapshot instead.
  root.classList.add('theme-switching');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduceMotion) {
    setTheme(newTheme);
    getComputedStyle(root).color; // commit the new styles before transitions return
    requestAnimationFrame(() => root.classList.remove('theme-switching'));
    return;
  }
  document.startViewTransition(() => setTheme(newTheme))
    .finished.finally(() => root.classList.remove('theme-switching'));
}

// Initialize App
document.addEventListener('DOMContentLoaded', async () => {
  initTheme();
  categories.init();
  setupInfoCardMotion();
  setupFoodPhotoPreview();
  setupDishSheet();
  setupMenuButtons();
  // Every button works straight away; the menu, categories and sign-in load side by side, so a slow
  // connection never leaves a page that looks ready but doesn't respond.
  loadCartData();
  setupEventListeners();
  ordering.init();
  updateCartBadge();
  await Promise.allSettled([checkAdminState(), loadMenu()]);
  registerServiceWorker();
});

// Admin Security Management
function setupFoodPhotoPreview() {
  const dialog = document.getElementById('foodPhotoPreview');
  const image = document.getElementById('foodPhotoImage');
  const caption = document.getElementById('foodPhotoCaption');
  const details = document.getElementById('cartItemPreviewDetails');
  let opener;
  let previousOverflow;
  let closing = false;
  const close = async () => {
    if (!dialog.open || closing) return;
    closing = true;
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await dialog.animate([
        { opacity: 1, transform: 'translateY(0) scale(1)' },
        { opacity: 0, transform: 'translateY(12px) scale(.94)' }
      ], { duration: 180, easing: 'ease-in', fill: 'forwards' }).finished;
    }
    dialog.close();
    dialog.getAnimations().forEach(animation => animation.cancel());
    document.documentElement.style.overflow = previousOverflow;
    opener?.focus({ preventScroll: true });
    image.removeAttribute('src');
    closing = false;
  };
  const open = target => {
    if (dialog.open) return;
    const entry = target.hasAttribute('data-cart-detail') ? cart[Number(target.dataset.cartDetail)] : null;
    const dish = entry && menuItems.find(item => item.id === entry.id);
    opener = target;
    image.hidden = !!entry && !dish?.image;
    if (!image.hidden) image.src = entry ? dish.image : target.currentSrc || target.src;
    image.alt = entry ? entry.name : target.alt;
    caption.textContent = image.alt;
    details.hidden = !entry;
    dialog.classList.toggle('cart-detail-preview', !!entry);
    if (entry) {
      details.innerHTML = `<p>${escapeHTML(dish?.description || 'No description available for this dish.')}</p>
        <dl><dt>Portion</dt><dd>${escapeHTML(entry.portion === 'single' ? 'Regular' : entry.portion || 'Regular')}</dd>
        <dt>Quantity</dt><dd>${Number(entry.quantity)}</dd><dt>Price each</dt><dd>₹${Number(entry.price)}</dd>
        <dt>Item subtotal</dt><dd>₹${Number(entry.price) * Number(entry.quantity)}</dd></dl>
        <p class="cart-detail-note">Tax is shown separately in the cart total.${!dish ? ' This dish is no longer listed on the menu.' : dish.available === false ? ' This dish is currently unavailable.' : ''}</p>`;
    }
    previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    dialog.showModal();
  };
  // Menu tile photos open the dish sheet instead (setupDishSheet).
  const previewable = target => target && !target.matches('.card-img');
  document.addEventListener('click', event => {
    const target = event.target.closest('.card-img, .center-dish-img:not(.hero-shop-logo), [data-cart-detail]');
    if (previewable(target)) open(target);
  });
  document.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.card-img, .center-dish-img:not(.hero-shop-logo), [data-cart-detail]') && previewable(event.target)) {
      event.preventDefault();
      open(event.target);
    }
  });
  dialog.querySelector('.photo-preview-close').addEventListener('click', close);
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
}

function setupInfoCardMotion() {
  document.querySelectorAll('.info-card').forEach(card => {
    let pop;
    const activate = () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const from = getComputedStyle(card).transform;
      pop?.cancel();
      pop = card.animate([
        { transform: from, offset: 0 },
        { transform: 'translateY(-6px) scale(1.025)', offset: .38 },
        { transform: 'translateY(-6px) scale(1.025)', offset: .6 },
        { transform: 'translateY(0) scale(1)', offset: 1 }
      ], { duration: 700, easing: 'cubic-bezier(.22,1,.36,1)' });
    };
    card.addEventListener('click', activate);
    card.addEventListener('keydown', event => {
      if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) {
        event.preventDefault();
        activate();
      }
    });
  });
}

async function checkAdminState() {
  if (!isSupabaseConfigured) return;
  const { data: { session } } = await supabase.auth.getSession();
  await refreshAdminState(session);
  
  // Listen for auth changes
  supabase.auth.onAuthStateChange((event, session) => {
    // Supabase advises against awaiting inside this callback.
    setTimeout(() => refreshAdminState(session), 0);
  });
}

async function refreshAdminState(session) {
  currentSession = session;
  const accountIcon = document.getElementById('accountIcon');
  if (accountIcon) accountIcon.className = session ? 'fa-solid fa-user-check' : 'fa-solid fa-user';
  await ordering.sessionChanged();
}

// The dishes first: categories without any are left out.
async function loadMenu() {
  await loadMenuData();
  await categories.load(menuItems);
}

// Load Menu Data from Supabase
async function loadMenuData() {
  if (!isSupabaseConfigured) {
    menuItems = [...DEFAULT_MENU];
    menuLoaded = true;
    initializePortions();
    renderMenu();
    return;
  }
  // supabase-js already retries a dropped connection a few times before giving up.
  const { data, error } = await supabase.from('menu_items').select('*');

  if (error || !data) {
    // Never show the built-in sample menu here: its prices are old and its dishes can't be ordered.
    console.error('Could not load menu from Supabase:', error?.message);
    showMenuError();
    return;
  } else {
    // Normalize: parse pricesJSON into a prices object
    menuItems = data.map(item => {
      if (item.pricesJSON && typeof item.pricesJSON === 'string') {
        try { item.prices = JSON.parse(item.pricesJSON); } catch(e) { /* ignore */ }
      } else if (item.pricesJSON && typeof item.pricesJSON === 'object') {
        item.prices = item.pricesJSON;
      }
      return item;
    });
  }

  menuLoaded = true;
  initializePortions();
  renderMenu();
}

function showMenuError() {
  const container = document.getElementById('foodGrid');
  document.getElementById('itemCount').textContent = '';
  container.innerHTML = `<div class="menu-error" role="alert"><i class="fa-solid fa-wifi" aria-hidden="true"></i><h3>We couldn’t load the menu</h3><p>Check your internet connection and try again.</p><button type="button" class="btn-minimal btn-primary-minimal">TRY AGAIN</button></div>`;
  const button = container.querySelector('button');
  button.onclick = () => { button.disabled = true; button.textContent = 'LOADING…'; loadMenu(); };
}

function initializePortions() {
  menuItems.forEach(item => {
    if (item.portionType === 'multi') {
      selectedPortions[item.id] = 'quarter';
    }
  });
  
}

function loadCartData() {
  const saved = localStorage.getItem(CART_STORAGE_KEY);
  if (saved) {
    try {
      cart = JSON.parse(saved);
    } catch(e) {
      cart = [];
    }
  }
}

function saveCartData() {
  localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
}

// Event Listeners Setup
function setupEventListeners() {
  // Theme Toggle Event Listeners
  const themeToggleBtn = document.getElementById('themeToggleBtn');

  if (themeToggleBtn) themeToggleBtn.addEventListener('click', toggleTheme);

  const accountBtn = document.getElementById('accountBtn');
  const accountBtnMobile = document.getElementById('accountBtnMobile');
  const closeAccountModalBtn = document.getElementById('closeAccountModalBtn');

  if (accountBtn) accountBtn.addEventListener('click', openAccountModal);
  if (accountBtnMobile) accountBtnMobile.addEventListener('click', openAccountModal);
  if (closeAccountModalBtn) closeAccountModalBtn.addEventListener('click', closeAccountModal);
  setupSheetDrag(document.getElementById('accountModal'), closeAccountModal);

  ['ordersBtn', 'ordersBtnMobile'].forEach(id => document.getElementById(id)?.addEventListener('click', openOrdersModal));
  document.getElementById('closeOrdersModalBtn')?.addEventListener('click', closeOrdersModal);
  setupSheetDrag(document.getElementById('ordersModal'), closeOrdersModal);


  // Category Scroll Tabs

  const categoryScroll = document.getElementById('categoryScroll');
  const categoryScrollPrev = document.getElementById('categoryScrollPrev');
  const categoryScrollNext = document.getElementById('categoryScrollNext');
  if (categoryScroll && categoryScrollPrev && categoryScrollNext) {
    const categoryScrollStep = () => Math.max(180, Math.round(categoryScroll.clientWidth * 0.72));
    const updateCategoryScrollControls = () => {
      const maxScrollLeft = categoryScroll.scrollWidth - categoryScroll.clientWidth;
      categoryScrollPrev.disabled = categoryScroll.scrollLeft <= 1;
      categoryScrollNext.disabled = categoryScroll.scrollLeft >= maxScrollLeft - 1;
    };

    categoryScrollPrev.addEventListener('click', () => {
      categoryScroll.scrollBy({ left: -categoryScrollStep(), behavior: 'smooth' });
    });
    categoryScrollNext.addEventListener('click', () => {
      categoryScroll.scrollBy({ left: categoryScrollStep(), behavior: 'smooth' });
    });
    categoryScroll.addEventListener('scroll', updateCategoryScrollControls, { passive: true });
    window.addEventListener('resize', updateCategoryScrollControls);
    new ResizeObserver(updateCategoryScrollControls).observe(categoryScroll);
    new MutationObserver(updateCategoryScrollControls).observe(categoryScroll, { childList: true });
    document.fonts.ready.then(updateCategoryScrollControls);
    updateCategoryScrollControls();
  }

  // Vegetarian is a focused view; the Non-Veg view is the complete restaurant menu.
  const dietFilterToggle = document.getElementById('dietFilterToggle');
  if (dietFilterToggle) {
    dietFilterToggle.addEventListener('click', () => {
      activeDiet = activeDiet === 'veg' ? 'non-veg' : 'veg';
      const label = document.getElementById('dietFilterLabel');
      dietFilterToggle.className = `diet-filter-toggle ${activeDiet}`;
      const icon = dietFilterToggle.querySelector('.diet-filter-icons');
      if (label) label.textContent = activeDiet === 'veg' ? 'Veg' : 'Non-Veg';
      if (icon) icon.innerHTML = activeDiet === 'veg'
        ? '<i class="fa-solid fa-leaf"></i>'
        : '<i class="fa-solid fa-drumstick-bite"></i><i class="fa-solid fa-leaf"></i>';
      renderMenu();
    });
  }

  // Search Input
  const searchInput = document.getElementById('searchInput');
  if (searchInput) {
    searchQuery = searchInput.value.toLowerCase().trim(); // typed while the menu was still loading
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value.toLowerCase().trim();
      renderMenu();
    });
  }

  // Drawer / Modals UI
  const cartBtn = document.getElementById('cartBtn');
  const cartBtnMobile = document.getElementById('cartBtnMobile');
  const mobileCartCta = document.getElementById('mobileCartCta');
  const closeCartBtn = document.getElementById('closeCartBtn');
  const clearCartBtn = document.getElementById('clearCartBtn');
  const undoClearCartBtn = document.getElementById('undoClearCartBtn');
  const overlay = document.getElementById('overlay');

  if (cartBtn) cartBtn.addEventListener('click', openCart);
  if (cartBtnMobile) cartBtnMobile.addEventListener('click', openCart);
  if (mobileCartCta) mobileCartCta.addEventListener('click', openCart);
  if (closeCartBtn) closeCartBtn.addEventListener('click', closeCart);
  document.getElementById('minimizeCartBtn')?.addEventListener('click', closeCart);
  if (clearCartBtn) clearCartBtn.addEventListener('click', clearCart);
  if (undoClearCartBtn) undoClearCartBtn.addEventListener('click', undoClearCart);
  if (overlay) overlay.addEventListener('click', closeAllModals);

  startSearchPlaceholderAnimation(searchInput);
  setupCategoryVisibility();
  setupMenuReveal();
  setupMenuHeading();
  setupSectionNav();
  setupStories({ isMultiPage, pageForHash: PAGE_FOR_HASH, pageAnchorY }); // before setupPages: its links come first
  setupPages();
  setupScrollReveal();
  setupGallery();
  updateOpenStatus();
  setInterval(updateOpenStatus, 60000);
  updateClosedNotice();
  window.addEventListener('shopstatus', () => { renderMenu(); updateFeaturedDish(); updateOpenStatus(); updateClosedNotice(); });
  setupImageParallax();
  setupFeaturedDishOrder();

  // Checkout
  const placeOrderBtn = document.getElementById('placeOrderBtn');
  if (placeOrderBtn) placeOrderBtn.addEventListener('click', placeOrder);
}

// Render Menu Cards
// The bundled hero shot was the seed placeholder; show a neutral tile rather than a photo of a different dish.
// Representative stock photos (public/menu-stock) stand in until the restaurant uploads its own.
// Their "Representative image" tag can be switched off by an admin (Settings); the choice is
// cached so the next visit hides it before first paint (see the inline <head> script).
// Website UI the admin picked (Settings → Website UI): this site is Modern; Classic is the frozen
// pre-overhaul snapshot built into /classic/ (classic branch). The choice is cached so the next
// visit redirects before first paint (see the inline <head> script). Dev servers have no /classic/.
const SITE_UI_CACHE_KEY = 'newform_site_ui_v1';
function syncSiteUi(ui) {
  if (ui !== 'classic' && ui !== 'modern') return;
  try { localStorage.setItem(SITE_UI_CACHE_KEY, ui); } catch { /* storage blocked */ }
  if (ui === 'classic' && import.meta.env.PROD) location.replace(`classic/${location.hash}`);
}

// Website layout the admin picked (Settings → Pages): 'single' scrolls through every section;
// 'multi' shows one page per nav tab (data-page in index.html) and cross-fades between them while
// the header, phone bar and cart stay. Cached so the inline <head> script picks the page before paint.
const SITE_PAGES_CACHE_KEY = 'newform_site_pages_v1';
const PAGE_FOR_HASH = { '': 'home', '#': 'home', '#menuSection': 'menu', '#placeBand': 'about', '#aboutSection': 'about', '#storiesSection': 'about', '#storyTable': 'about', '#storyArabia': 'about', '#storyKerala': 'about', '#gallerySection': 'about', '#contactSection': 'contact' };
const HASH_FOR_PAGE = { home: '', menu: '#menuSection', about: '#placeBand', contact: '#contactSection' };
const PAGE_FADE_MS = 260;
const isMultiPage = () => document.documentElement.classList.contains('pages-multi');
const currentPage = () => document.documentElement.dataset.currentPage || 'home';

function syncSitePages(mode) {
  if (mode !== 'single' && mode !== 'multi') return;
  try { localStorage.setItem(SITE_PAGES_CACHE_KEY, mode); } catch { /* storage blocked */ }
  if ((mode === 'multi') === isMultiPage()) return;
  const root = document.documentElement;
  root.classList.toggle('pages-multi', mode === 'multi');
  if (mode === 'multi') root.dataset.currentPage = PAGE_FOR_HASH[location.hash || arrivedAt] || 'home';
  else delete root.dataset.currentPage;
  window.dispatchEvent(new Event('scroll')); // re-run the nav highlight and menu bar for the new layout
}

let pageSwitch = null;
let setSpyActive = () => {}; // set by setupSectionNav: moves the nav highlight
// Where a link lands inside its page: the page top, or a later section such as the gallery.
function pageAnchorY(hash) {
  const target = hash && hash !== HASH_FOR_PAGE[PAGE_FOR_HASH[hash]] ? document.querySelector(hash) : null;
  if (!target) return 0;
  return Math.max(0, target.getBoundingClientRect().top + window.scrollY - (document.querySelector('.header')?.offsetHeight || 0) - 12);
}

async function goToPage(page, { push = true, hash = HASH_FOR_PAGE[page] } = {}) {
  const root = document.documentElement;
  if (page === currentPage()) return smoothScrollTo(pageAnchorY(hash));
  if (push) history.pushState(null, '', `${location.pathname}${location.search}${hash}`);
  setSpyActive(page); // the nav bubble glides over while the old page fades out
  const token = pageSwitch = {};
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    root.classList.add('page-leaving');
    await new Promise(resolve => setTimeout(resolve, PAGE_FADE_MS));
    if (pageSwitch !== token) return; // a newer tap took over
  }
  root.classList.remove('page-leaving');
  root.classList.add('page-entering');
  root.dataset.currentPage = page;
  window.scrollTo({ top: pageAnchorY(hash), behavior: 'instant' });
  window.dispatchEvent(new Event('scroll'));
  // Two frames so the hidden state paints first and the fade-in runs; the timer covers paused frames.
  const reveal = () => { if (pageSwitch === token) root.classList.remove('page-entering'); };
  requestAnimationFrame(() => requestAnimationFrame(reveal));
  setTimeout(reveal, 120);
}

// In multi-page mode every in-page section link (nav, hero, splash, footer) opens its page instead
// of scrolling. Capture phase, so the single-page scroll handlers on those links never run.
function setupPages() {
  document.addEventListener('click', event => {
    if (!isMultiPage() || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const link = event.target.closest?.('a[href^="#"]');
    const hash = link?.getAttribute('href');
    const page = link && PAGE_FOR_HASH[hash];
    if (!page) return;
    event.preventDefault();
    event.stopPropagation();
    goToPage(page, { hash: hash === '#' ? '' : hash });
  }, true);
  window.addEventListener('popstate', () => {
    if (isMultiPage()) goToPage(PAGE_FOR_HASH[location.hash] || 'home', { push: false, hash: location.hash });
  });
}

// Welcome splash style the admin picked (Settings → Welcome splash). Cached for the inline chooser in
// index.html, which stamps that style on the next page load (this load's splash is already up).
const SPLASH_STYLE_CACHE_KEY = 'newform_splash_style_v1';
function syncSplashStyle(style) {
  if (!['classic', 'modern', 'modern-alt'].includes(style)) return;
  try { localStorage.setItem(SPLASH_STYLE_CACHE_KEY, style); } catch { /* storage blocked */ }
}

const STOCK_TAG_CACHE_KEY = 'newform_stock_tag_v1';
function syncStockTag(show) {
  if (typeof show !== 'boolean') return;
  document.documentElement.classList.toggle('hide-stock-tag', !show);
  try { localStorage.setItem(STOCK_TAG_CACHE_KEY, show ? 'on' : 'off'); } catch { /* storage blocked */ }
}

function isStockPhoto(image) {
  return /^menu-stock\//.test(String(image || '').trim());
}

// The original bundled placeholder photos are ~900 KB PNGs; lighter WebP copies sit beside them.
const LIGHT_ASSETS = /(^|\/)assets\/(mandhi|alfaham|beeffry|hero)\.png(\?.*)?$/;
function photoSrc(image) {
  return String(image || '').replace(LIGHT_ASSETS, '$1assets/$2.webp');
}

function hasDishPhoto(image) {
  const src = String(image || '').trim();
  return Boolean(src) && !/(^|\/)assets\/hero\.png(\?.*)?$/.test(src);
}

function getTagTone(tag) {
  const normalizedTag = String(tag || '').trim().toLowerCase();
  if (normalizedTag === 'bestseller') return 'tag-bestseller';
  if (normalizedTag === 'popular') return 'tag-popular';
  if (normalizedTag === 'spicy') return 'tag-spicy';
  return '';
}

function dishMeta(item) {
  return `<div class="card-meta">
    <span class="diet-icon ${escapeHTML(item.diet)}" aria-label="${item.diet === 'veg' ? 'Vegetarian' : 'Non-vegetarian'}"></span>
    ${item.tag ? `<span class="card-badge ${getTagTone(item.tag)}">${escapeHTML(item.tag)}</span>` : ''}
  </div>`;
}

let dishSheetId = null;

function portionOffset(portion) {
  return portion === 'quarter' ? '0px' : portion === 'half' ? 'calc(100% + 4px)' : 'calc(200% + 8px)';
}

function dishSheetAction(item, portion) {
  const shop = ordering.getShop();
  const name = escapeHTML(item.name);
  const cartEntry = cart.find(entry => entry.cartId === `${item.id}_${portion}`);
  if (item.available === false) return '<button class="add-cart-btn" disabled>OUT OF STOCK</button>';
  if (!shop.open) return `<button class="add-cart-btn add-cart-closed" disabled>${escapeHTML(shop.button)}</button>`;
  if (!cartEntry) return '<button type="button" class="add-cart-btn" data-sheet-add>ADD</button>';
  return `<div class="card-qty-control" aria-label="Quantity for ${name}">
    <button type="button" data-sheet-qty="-1" aria-label="Remove one ${name}">−</button>
    <span>${cartEntry.quantity}</span>
    <button type="button" data-sheet-qty="1" aria-label="Add one ${name}">+</button>
  </div>`;
}

// Portion taps update the sheet in place so the selector slides and the price rolls, as on the cards.
function selectSheetPortion(portion) {
  const body = document.getElementById('dishSheetBody');
  const item = menuItems.find(menuItem => menuItem.id === dishSheetId);
  // Tapping the size that's already picked does nothing (no stretch, no price roll).
  if (!body || !item?.prices || (selectedPortions[item.id] || 'quarter') === portion) return;
  window.selectPortion(item.id, portion);
  const selector = body.querySelector('.portion-selector');
  selector.style.setProperty('--portion-offset', portionOffset(portion));
  stretchPill(selector);
  body.querySelectorAll('.portion-btn').forEach(button => {
    const active = button.dataset.sheetPortion === portion;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  animatePrice(body.querySelector('.dish-sheet-price'), item.prices[portion]);
  body.querySelector('.dish-sheet-cart').innerHTML = dishSheetAction(item, portion);
}

function renderDishSheet() {
  const sheet = document.getElementById('dishSheet');
  const body = document.getElementById('dishSheetBody');
  if (!sheet?.open || !body) return;
  const item = menuItems.find(menuItem => menuItem.id === dishSheetId);
  if (!item) return closeDishSheet();
  const multi = item.portionType === 'multi' && item.prices;
  const portion = multi ? (selectedPortions[item.id] || 'quarter') : 'single';
  const price = multi ? (item.prices[portion] || item.prices.quarter) : item.price;
  const shop = ordering.getShop();
  const name = escapeHTML(item.name);
  const hasPhoto = hasDishPhoto(item.image);
  const portions = [['quarter', 'Qtr'], ['half', 'Half'], ['full', 'Full']];
  const pairs = pairsWith(item, menuItems);
  body.innerHTML = `
    <div class="dish-sheet-media${hasPhoto ? '' : ' photo-missing'}">
      ${hasPhoto ? `<img src="${escapeHTML(photoSrc(item.image))}" alt="${name}" draggable="false" decoding="async">` : ''}
      <div class="card-photo-placeholder" aria-hidden="true"><i class="fa-solid fa-utensils"></i><span>Photo coming soon</span></div>
      ${hasPhoto && isStockPhoto(item.image) ? '<span class="card-stock-tag">Representative image</span>' : ''}
    </div>
    <div class="dish-sheet-info">
      <div class="dish-sheet-head">
        <div class="dish-sheet-title">
          ${dishMeta(item)}
          <h3 id="dishSheetName">${name}</h3>
          <p class="dish-sheet-price price-amount" data-price="${Number(price)}">₹${Number(price).toLocaleString('en-IN')}</p>
        </div>
        <div class="dish-sheet-action">
          <div class="dish-sheet-cart">${dishSheetAction(item, portion)}</div>
          ${multi ? '<small class="card-customisable">Customisable</small>' : ''}
        </div>
      </div>
      ${multi ? `<div class="portion-selector dish-sheet-portions" style="--portion-offset:${portionOffset(portion)}">
        ${portions.map(([key, label]) => `<button type="button" class="portion-btn${portion === key ? ' active' : ''}" aria-pressed="${portion === key}" data-sheet-portion="${key}">${label}<span class="portion-price"> (₹${Number(item.prices[key])})</span></button>`).join('')}
      </div>` : ''}
      ${item.description ? `<p class="dish-sheet-desc">${escapeHTML(item.description)}</p>` : ''}
      ${!shop.open && item.available !== false ? `<p class="dish-sheet-note">${escapeHTML(shop.message)}</p>` : ''}
      ${pairs.length ? `<div class="dish-sheet-pairs"><h4>Pairs well with</h4><div>${pairs.map(pair => `<button type="button" data-sheet-pair="${escapeHTML(pair.id)}">${escapeHTML(pair.name)}</button>`).join('')}</div></div>` : ''}
    </div>`;
}

let dishSheetOpener = null;

function openDishSheet(itemId, opener) {
  const sheet = document.getElementById('dishSheet');
  if (!sheet || !menuItems.some(item => item.id === itemId)) return;
  dishSheetId = itemId;
  dishSheetOpener = opener || null;
  if (!sheet.open) {
    const root = document.documentElement;
    root.style.setProperty('--scrollbar-gap', `${window.innerWidth - root.clientWidth}px`);
    sheet.showModal();
    root.classList.add('dish-sheet-open');
  }
  renderDishSheet();
  sheet.querySelector('.dish-sheet-body').scrollTop = 0;
}

async function closeDishSheet() {
  const sheet = document.getElementById('dishSheet');
  if (!sheet?.open || sheet.classList.contains('is-closing')) return;
  sheet.classList.add('is-closing');
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    await new Promise(resolve => setTimeout(resolve, 260));
  }
  sheet.close();
  sheet.classList.remove('is-closing');
  sheet.style.removeProperty('--sheet-drag');
  document.documentElement.classList.remove('dish-sheet-open');
  dishSheetOpener?.focus?.({ preventScroll: true });
  dishSheetId = null;
}

function setupDishSheet() {
  const sheet = document.getElementById('dishSheet');
  if (!sheet) return;
  const opensSheet = target => !target.closest('button, .portion-selector, .card-qty-control');
  document.getElementById('foodGrid')?.addEventListener('click', event => {
    const card = event.target.closest('.food-card[data-dish]');
    if (card && opensSheet(event.target)) openDishSheet(card.dataset.dish, card.querySelector('.card-img'));
  });
  document.getElementById('foodGrid')?.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('.card-img')) {
      event.preventDefault();
      openDishSheet(event.target.closest('.food-card').dataset.dish, event.target);
    }
  });
  sheet.addEventListener('click', event => {
    if (event.target === sheet || event.target.closest('.dish-sheet-close')) return closeDishSheet();
    const id = dishSheetId;
    const pairButton = event.target.closest('[data-sheet-pair]');
    if (pairButton) return openDishSheet(pairButton.dataset.sheetPair, dishSheetOpener);
    const portionButton = event.target.closest('[data-sheet-portion]');
    if (portionButton) {
      selectSheetPortion(portionButton.dataset.sheetPortion);
    } else if (event.target.closest('[data-sheet-add]')) {
      window.addToCart(id);
    } else if (event.target.closest('[data-sheet-qty]')) {
      const item = menuItems.find(menuItem => menuItem.id === id);
      const portion = item?.portionType === 'multi' ? (selectedPortions[id] || 'quarter') : 'single';
      window.updateCartItemQty(`${id}_${portion}`, Number(event.target.closest('[data-sheet-qty]').dataset.sheetQty));
    }
  });
  sheet.addEventListener('cancel', event => { event.preventDefault(); closeDishSheet(); });
  setupSheetDrag(sheet, closeDishSheet);
}

// Tile ADD: dishes with portions open the sheet to choose one first.
function addFromCard(itemId, clickEvent, button) {
  const item = menuItems.find(menuItem => menuItem.id === itemId);
  if (item?.portionType === 'multi') return openDishSheet(itemId, button);
  window.addToCart(itemId, clickEvent);
}

// Buttons on the dish tiles and in the cart. One listener each, as the page's security policy (page-security.js)
// refuses code written inside the markup.
function setupMenuButtons() {
  const grid = document.getElementById('foodGrid');
  grid?.addEventListener('click', event => {
    const button = event.target.closest('button');
    const id = button?.closest('.food-card')?.dataset.dish;
    if (!id) return;
    if (button.dataset.portion) window.selectPortion(id, button.dataset.portion);
    else if (button.dataset.cartId) window.updateCartItemQty(button.dataset.cartId, Number(button.dataset.qty));
    else if ('add' in button.dataset) addFromCard(id, event, button);
  });
  // A photo that fails to load falls back to the "coming soon" tile (error events don't bubble, so capture).
  grid?.addEventListener('error', event => {
    if (!event.target.matches?.('.card-img')) return;
    event.target.closest('.card-img-container').classList.add('photo-missing');
    event.target.remove();
  }, true);
  document.getElementById('cartBody')?.addEventListener('click', event => {
    const button = event.target.closest('[data-cart-row]');
    if (button) updateCartQty(Number(button.dataset.cartRow), Number(button.dataset.qty));
  });
}

function renderMenu(animate = false) {
  if (!menuLoaded) return;
  updateFeaturedDish();
  setupDescriptionScroll.resizeObserver?.disconnect();
  setupDescriptionScroll.visibilityObserver?.disconnect();
  const container = document.getElementById('foodGrid');
  const countEl = document.getElementById('itemCount');
  if (!container) return;

  // Filter Items
  const specials = selectSpecials(menuItems);
  const search = searchMenu(menuItems, searchQuery);
  const filtered = menuItems.filter(item => {
    const matchesCat = activeCategory === 'specials' ? (Boolean(searchQuery) || specials.has(item.id)) : (activeCategory === 'all' || item.category === activeCategory);
    // Non-Veg is the default full menu view; Veg narrows it to vegetarian dishes only.
    const matchesDiet = activeDiet !== 'veg' || item.diet === 'veg';
    return matchesCat && matchesDiet && search.match(item);
  }).sort((a, b) => Number(b.category === 'mandhi') - Number(a.category === 'mandhi'));

  if (countEl) countEl.textContent = `${filtered.length} DISHES`;

  const searchNote = document.getElementById('searchNote');
  if (searchNote) {
    searchNote.hidden = !search.note || filtered.length === 0;
    searchNote.textContent = searchNote.hidden ? '' : search.note;
  }

  if (filtered.length === 0) {
    container.innerHTML = `
      <div style="text-align:center; padding:60px 20px; color:var(--text-muted); grid-column:1/-1;">
        <i class="fa-solid fa-utensils" style="font-size:2.5rem; margin-bottom:12px;"></i>
        <h3>No dishes found</h3>
        <p>Try searching for another dish.</p>
      </div>
    `;
    return;
  }

  // While the shop is closed every dish stays visible but greyed out and can't be added.
  const shopState = ordering.getShop();
  container.innerHTML = filtered.map(item => {
    const currentPortion = selectedPortions[item.id] || 'quarter';
    let currentPrice = item.price;
    if (item.portionType === 'multi' && item.prices) {
      currentPrice = item.prices[currentPortion] || item.prices.quarter;
    }
    const currentCartId = `${item.id}_${item.portionType === 'multi' ? currentPortion : 'single'}`;
    const cartEntry = cart.find(entry => entry.cartId === currentCartId);
    // Menu rows are admin-editable data: escape every value placed into markup.
    const name = escapeHTML(item.name);
    const id = escapeHTML(item.id);
    const hasPhoto = hasDishPhoto(item.image);

    return `
      <div class="food-card${shopState.open ? '' : ' is-closed'}" id="card-${id}" data-dish="${id}">
        <div class="card-img-container${hasPhoto ? '' : ' photo-missing'}">
          ${hasPhoto ? `<img src="${escapeHTML(photoSrc(item.image))}" alt="${name}" class="card-img" loading="lazy" decoding="async" role="button" tabindex="0" aria-label="Preview ${name}">` : ''}
          <div class="card-photo-placeholder" aria-hidden="true"><i class="fa-solid fa-utensils"></i><span>Photo coming soon</span></div>
          ${hasPhoto && isStockPhoto(item.image) ? '<span class="card-stock-tag">Representative image</span>' : ''}
        </div>
        <div class="card-body">
          ${dishMeta(item)}
          <h3 class="food-name">${name}</h3>
          <p class="food-desc"><span class="food-desc-text">${escapeHTML(item.description)}</span></p>
          ${item.available === false ? '<small class="danger">Out of stock</small>' : ''}
          
          ${item.portionType === 'multi' ? `
            <div class="portion-selector" style="--portion-offset:${currentPortion === 'quarter' ? '0px' : currentPortion === 'half' ? 'calc(100% + 4px)' : 'calc(200% + 8px)'}">
              <button class="portion-btn ${currentPortion === 'quarter' ? 'active' : ''}" aria-label="Quarter, ₹${item.prices.quarter}" data-portion="quarter">Qtr<span class="portion-price"> (₹${item.prices.quarter})</span></button>
              <button class="portion-btn ${currentPortion === 'half' ? 'active' : ''}" aria-label="Half, ₹${item.prices.half}" data-portion="half">Half<span class="portion-price"> (₹${item.prices.half})</span></button>
              <button class="portion-btn ${currentPortion === 'full' ? 'active' : ''}" aria-label="Full, ₹${item.prices.full}" data-portion="full">Full<span class="portion-price"> (₹${item.prices.full})</span></button>
            </div>
          ` : ''}

          <div class="card-footer">
            <div class="price-display">
              <span class="price-amount">₹${currentPrice}</span>
            </div>
            ${item.available === false ? '<button class="add-cart-btn" disabled>OUT OF STOCK</button>' : !shopState.open ? `<button class="add-cart-btn add-cart-closed" disabled>${escapeHTML(shopState.button)}</button>` : cartEntry ? `
              <div class="card-qty-control" aria-label="Quantity for ${name}">
                <button type="button" data-cart-id="${escapeHTML(currentCartId)}" data-qty="-1" aria-label="Remove one ${name}">−</button>
                <span>${cartEntry.quantity}</span>
                <button type="button" data-cart-id="${escapeHTML(currentCartId)}" data-qty="1" aria-label="Add one ${name}">+</button>
              </div>
            ` : `
              <button class="add-cart-btn" data-add>+ ADD</button>
            `}
            ${item.portionType === 'multi' ? '<small class="card-customisable">Customisable</small>' : ''}
          </div>
        </div>
      </div>
    `;
  }).join('');
  balanceSpecialsGrid();
  setupDescriptionScroll(container);
  renderDishSheet();
  if (animate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    [...container.querySelectorAll('.food-card')].slice(0,12).forEach((card,index) => {
      card.animate([{opacity:0,transform:'translateY(14px) scale(.98)'},{opacity:1,transform:'translateY(0) scale(1)'}],
        {duration:350,delay:Math.min(index,5)*35,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'});
    });
  }
}

// Specials is a curated showcase: trim leftover cards so the grid always ends on a
// full row (5/4/3 across on desktop, 2 on phones). Other tabs and searches show
// every dish, since hiding one there would make it unorderable.
let balanceGridObserver = null;

function balanceSpecialsGrid() {
  const container = document.getElementById('foodGrid');
  const countEl = document.getElementById('itemCount');
  if (!container) return;
  const cards = [...container.querySelectorAll('.food-card')];
  const columns = getComputedStyle(container).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
  const balance = activeCategory === 'specials' && !searchQuery && cards.length > columns;
  const keep = balance ? cards.length - (cards.length % columns) : cards.length;
  cards.forEach((card, index) => { card.hidden = index >= keep; });
  if (countEl) countEl.textContent = `${keep} DISHES`;

  if (!balanceGridObserver) {
    // Column count changes with the window width; rebalance when it does.
    let lastColumns = columns;
    balanceGridObserver = new ResizeObserver(() => {
      const now = getComputedStyle(container).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
      if (now !== lastColumns) { lastColumns = now; balanceSpecialsGrid(); }
    });
    balanceGridObserver.observe(container);
  }
}

// Measure only on layout changes; CSS handles motion without scroll-frame work.
function setupDescriptionScroll(container) {
  const measure = (description) => {
    const text = description.querySelector('.food-desc-text');
    const overflow = Math.max(0, text.scrollHeight - description.clientHeight);
    description.classList.toggle('has-overflow', overflow > 2);
    description.style.setProperty('--description-travel', `${-overflow}px`);
    description.style.setProperty('--description-duration', `${Math.max(10, overflow / 9 + 6)}s`);
    description.tabIndex = overflow > 2 ? 0 : -1;
  };
  const resizeObserver = new ResizeObserver(entries => entries.forEach(({ target }) => measure(target)));
  const visibilityObserver = new IntersectionObserver(entries => entries.forEach(({ target, isIntersecting }) => {
    target.classList.toggle('description-visible', isIntersecting);
  }));
  container.querySelectorAll('.food-desc').forEach(description => {
    measure(description);
    const returnToStart = () => {
      const text = description.querySelector('.food-desc-text');
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        description.scrollTo({ top: 0, behavior: 'instant' });
        return;
      }
      const from = getComputedStyle(text).transform;
      description._returnAnimation?.cancel();
      const scrolling = text.getAnimations().find(animation => animation.animationName === 'description-scroll');
      if (!scrolling) return;
      description.classList.add('description-returning');
      const returning = text.animate(
        [{ transform: from }, { transform: 'translateY(0)' }],
        { duration: 450, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' }
      );
      description._returnAnimation = returning;
      returning.onfinish = () => {
        scrolling.currentTime = 0;
        returning.cancel();
        description._returnAnimation = null;
        // The loop starts with a reading pause; CSS still pauses off-screen text.
        description.classList.remove('description-returning');
      };
    };
    description.addEventListener('click', returnToStart);
    description.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        returnToStart();
      }
    });
    resizeObserver.observe(description);
    visibilityObserver.observe(description);
  });
  setupDescriptionScroll.resizeObserver = resizeObserver;
  setupDescriptionScroll.visibilityObserver = visibilityObserver;
}

// Portion Selection Handler
function animatePrice(element, nextPrice, { hero = false } = {}) {
  if (!element || !Number.isFinite(Number(nextPrice))) return;

  const previousPrice = Number(element.dataset.price || String(element.textContent).replace(/[^\d.]/g, '')) || 0;
  const targetPrice = Number(nextPrice);
  const duration = 360;
  const start = performance.now();

  cancelAnimationFrame(element._priceAnimationFrame);
  element.classList.remove('price-rolling');
  // Restart the small emphasis animation even if the user switches portions quickly.
  void element.offsetWidth;
  element.classList.add('price-rolling');

  const render = (value) => {
    const whole = Math.round(value).toLocaleString('en-IN');
    element.innerHTML = hero ? `₹${whole}<sup>.00</sup>` : `₹${whole}`;
  };

  const tick = (now) => {
    const progress = Math.min((now - start) / duration, 1);
    // Ease out: the digits move quickly at first and settle cleanly at the price.
    const eased = 1 - Math.pow(1 - progress, 3);
    render(previousPrice + (targetPrice - previousPrice) * eased);
    if (progress < 1) {
      element._priceAnimationFrame = requestAnimationFrame(tick);
    } else {
      element.dataset.price = String(targetPrice);
      element.classList.remove('price-rolling');
    }
  };

  element._priceAnimationFrame = requestAnimationFrame(tick);
}

window.selectPortion = function(itemId, portion) {
  const changed = (selectedPortions[itemId] || 'quarter') !== portion;
  selectedPortions[itemId] = portion;
  updateFeaturedDish();
  const card = document.getElementById(`card-${itemId}`);
  const item = menuItems.find(menuItem => menuItem.id === itemId);
  if (!card || !item?.prices) return;
  const selector = card.querySelector('.portion-selector');
  selector.style.setProperty('--portion-offset', portionOffset(portion));
  if (changed) stretchPill(selector);
  card.querySelectorAll('.portion-btn').forEach(button => button.classList.toggle('active', button.textContent.toLowerCase().startsWith(portion === 'quarter' ? 'qtr' : portion)));
  animatePrice(card.querySelector('.price-amount'), item.prices[portion]);
};

// Add to Cart
window.addToCart = function(itemId, clickEvent) {
  const item = menuItems.find(i => i.id === itemId);
  if (!item) return;
  if (item.available === false) return showToast('This dish is currently unavailable.', 'error');
  const shop = ordering.getShop();
  if (!shop.open) return showToast(shop.message);

  const portion = item.portionType === 'multi' ? (selectedPortions[itemId] || 'quarter') : 'single';
  let price = item.price;
  if (item.portionType === 'multi' && item.prices) {
    price = item.prices[portion];
  }

  const cartId = `${itemId}_${portion}`;
  const existing = cart.find(c => c.cartId === cartId);

  if (existing) {
    existing.quantity += 1;
  } else {
    cart.push({
      cartId,
      id: item.id,
      name: item.name,
      portion: portion !== 'single' ? portion.toUpperCase() : '',
      price: price,
      quantity: 1,
      image: item.image
    });
  }

  saveCartData();
  lastClearedCart = null;
  updateCartBadge();
  updateClearCartControls();
  const button = clickEvent?.currentTarget;
  // Menu tiles are too narrow for the "Added to cart" label; swap straight to the quantity stepper.
  if (!button || button.closest('#foodGrid')) {
    renderMenu();
  } else {
    const defaultLabel = button.dataset.defaultLabel || button.textContent.trim();
    button.dataset.defaultLabel = defaultLabel;
    button.classList.remove('button-added');
    void button.offsetWidth;
    button.classList.add('button-added');
    button.disabled = true;
    button.textContent = 'ADDED TO CART';
    setTimeout(() => {
      button.classList.remove('button-added');
      button.disabled = false;
      button.textContent = defaultLabel;
    }, 1500);
    setTimeout(renderMenu, 650);
  }
  showToast('Item added');
};

// Update Cart Badge
function updateCartBadge() {
  const totalCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const badge1 = document.getElementById('cartBadge');
  const mobileCta = document.getElementById('mobileCartCta');
  const mobileCtaCount = document.getElementById('mobileCartCtaCount');
  if (badge1) badge1.textContent = totalCount;
  if (mobileCta) mobileCta.hidden = totalCount === 0;
  if (mobileCtaCount) mobileCtaCount.textContent = totalCount ? String(totalCount) : '';
  window.dispatchEvent(new Event('cartchange')); // Place order follows the cart (orders.js)
  // Full "Go to cart" pill when the cart changes, shrinking to a small cart icon after 10s.
  if (mobileCta && totalCount !== lastCtaCount) {
    lastCtaCount = totalCount;
    mobileCta.classList.remove('is-compact');
    clearTimeout(ctaCompactTimer);
    if (totalCount) ctaCompactTimer = setTimeout(() => mobileCta.classList.add('is-compact'), 10000);
  }
}

function updateClearCartControls() {
  const clearButton = document.getElementById('clearCartBtn');
  const undoButton = document.getElementById('undoClearCartBtn');
  if (clearButton) clearButton.disabled = cart.length === 0;
  if (undoButton) undoButton.hidden = !lastClearedCart?.length;
}

function clearCart() {
  if (!cart.length) return;
  lastClearedCart = cart.map(item => ({ ...item }));
  cart = [];
  saveCartData();
  updateCartBadge();
  updateClearCartControls();
  renderCart();
  renderMenu();
  showToast('Cart cleared. Tap Undo to restore it.');
}

function undoClearCart() {
  if (!lastClearedCart?.length) return;
  cart = lastClearedCart.map(item => ({ ...item }));
  lastClearedCart = null;
  saveCartData();
  updateCartBadge();
  updateClearCartControls();
  renderCart();
  renderMenu();
  showToast('Cart restored.');
}

// Render Cart Drawer Contents
function renderCart() {
  const cartBody = document.getElementById('cartBody');
  const subtotalEl = document.getElementById('cartSubtotal');
  const taxEl = document.getElementById('cartTax');
  const totalEl = document.getElementById('cartTotal');

  if (!cartBody) return;
  updateClearCartControls();

  if (cart.length === 0) {
    cartBody.innerHTML = `
      <div style="text-align:center; padding:40px 0; color:var(--text-muted);">
        <i class="fa-solid fa-basket-shopping" style="font-size:2.5rem; margin-bottom:12px;"></i>
        <p>Your cart is empty.</p>
      </div>
    `;
    if (subtotalEl) subtotalEl.textContent = money(0);
    if (taxEl) taxEl.textContent = money(0);
    if (totalEl) totalEl.textContent = money(0);
    return;
  }

  cartBody.innerHTML = cart.map((item, idx) => `
    <div class="cart-item">
      <div class="cart-item-details" role="button" tabindex="0" data-cart-detail="${idx}" aria-label="View details for ${escapeHTML(item.name)}">
        <div style="font-family:var(--font-heading); font-weight:700; font-size:0.95rem;">${escapeHTML(item.name)}</div>
        <div style="font-size:0.75rem; color:var(--text-muted);">${item.portion ? `Portion: ${escapeHTML(item.portion)} | ` : ''}${money(item.price)} each</div>
        <div style="font-weight:700; color:var(--primary); font-size:0.9rem;">${money(item.price * item.quantity)}</div>
        <small class="cart-detail-hint">View details ›</small>
      </div>
      <div class="cart-qty-control" aria-label="Quantity">
        <button data-cart-row="${idx}" data-qty="-1" aria-label="Reduce quantity">−</button>
        <span>${item.quantity}</span>
        <button data-cart-row="${idx}" data-qty="1" aria-label="Increase quantity">+</button>
      </div>
    </div>
  `).join('');

  const { subtotal, tax: gst, total } = calculateCartTotals();

  if (subtotalEl) subtotalEl.textContent = money(subtotal);
  if (taxEl) taxEl.textContent = money(gst);
  if (totalEl) totalEl.textContent = money(total);
  ordering.updateCheckout();
}

function updateCartQty(index, delta) {
  if (cart[index]) {
    cart[index].quantity += delta;
    if (cart[index].quantity <= 0) {
      cart.splice(index, 1);
    }
  }
  saveCartData();
  lastClearedCart = null;
  updateCartBadge();
  updateClearCartControls();
  renderCart();
}

window.updateCartItemQty = function(cartId, delta) {
  const index = cart.findIndex(item => item.cartId === cartId);
  if (index < 0) return;
  cart[index].quantity += delta;
  if (cart[index].quantity <= 0) cart.splice(index, 1);
  saveCartData();
  lastClearedCart = null;
  updateCartBadge();
  updateClearCartControls();
  renderMenu();
  if (document.getElementById('cartDrawer')?.classList.contains('active')) renderCart();
};

// Open/Close Cart Drawer
function openCart() {
  renderCart();
  ordering.updateCheckout();
  document.getElementById('overlay').classList.add('active');
  document.getElementById('cartDrawer').classList.add('active');
  document.getElementById('cartScroll').scrollTop = 0;
}

function closeCart() {
  document.getElementById('overlay').classList.remove('active');
  document.getElementById('cartDrawer').classList.remove('active');
}

function closeAllModals() {
  closeCart();
  closeAccountModal();
  closeOrdersModal();
  ordering.closeTracking();
}

function startSearchPlaceholderAnimation(input) {
  if (!input) return;
  const words = ['Mandhi', 'Alfaham', 'Beef Fry', 'Paneer'];
  let wordIndex = 0, letterIndex = 0, deleting = false;
  setInterval(() => {
    if (document.activeElement === input || input.value) return;
    const word = words[wordIndex];
    input.placeholder = `Search ${word.slice(0, letterIndex)}${letterIndex < word.length ? '|' : ''}`;
    if (!deleting && letterIndex === word.length) deleting = true;
    else if (deleting && letterIndex === 0) { deleting = false; wordIndex = (wordIndex + 1) % words.length; }
    else letterIndex += deleting ? -1 : 1;
  }, 150);
}

// Centre the small floating logo on the search field of the (collapsed) glass search bar.
function alignCompactLogo(controls, logo) {
  const row = controls?.querySelector('.search-filter-row');
  if (!row || !logo) return;
  const offset = row.getBoundingClientRect().top - controls.getBoundingClientRect().top + row.offsetHeight / 2;
  // Collapsed, the bar's top sits at its sticky top minus the header height it slid over.
  const collapsedTop = (parseFloat(getComputedStyle(controls).top) || 0) - (document.querySelector('.header')?.offsetHeight || 0);
  logo.style.setProperty('--compact-logo-top', `${Math.max(4, collapsedTop + offset - logo.offsetHeight / 2)}px`);
}

function setupCategoryVisibility() {
  const categories = document.querySelector('.category-scroll-shell');
  const header = document.querySelector('.header');
  const controls = document.querySelector('.controls-wrapper');
  const compactLogo = document.getElementById('compactBrandLogo');
  if (!categories) return;
  window.addEventListener('scroll', () => {
    if (window.innerWidth > 768) {
      categories.classList.remove('is-collapsed');
      header?.classList.remove('is-mobile-collapsed');
      controls?.classList.remove('header-collapsed');
      compactLogo?.classList.remove('visible');
      return;
    }
    const currentY = window.scrollY;
    // Opening the tabs changes sticky layout; ignore its scroll-anchor adjustment.
    if (performance.now() < Number(categories.dataset.revealUntil || 0)) {
      lastScrollY = currentY;
      return;
    }
    if (currentY > 170 && currentY > lastScrollY + 8) categories.classList.add('is-collapsed');
    if (currentY < lastScrollY - 8) categories.classList.remove('is-collapsed');
    const headerHeight = header?.offsetHeight || 0;
    const searchReachedHeader = controls && controls.getBoundingClientRect().top <= headerHeight + 2;
    // Past the menu the search bar slides away, so the full header must stay visible.
    const pastMenu = controls?.classList.contains('past-menu');
    const collapseHeader = !pastMenu && searchReachedHeader && currentY > lastScrollY + 8;
    const restoreHeader = pastMenu || !searchReachedHeader || currentY < lastScrollY - 8;
    if (collapseHeader) {
      header?.classList.add('is-mobile-collapsed');
      controls?.classList.add('header-collapsed');
      alignCompactLogo(controls, compactLogo);
      compactLogo?.classList.add('visible');
    } else if (restoreHeader) {
      header?.classList.remove('is-mobile-collapsed');
      controls?.classList.remove('header-collapsed');
      compactLogo?.classList.remove('visible');
    }
    lastScrollY = currentY;
  }, { passive: true });
}

// The search & category bar stays hidden while the hero is in view and slides
// in after the first scroll. Menu links glide down to it with an eased scroll.
const MENU_REVEAL_SCROLL_Y = 40;

function setupMenuReveal() {
  const controls = document.querySelector('.controls-wrapper');
  const menu = document.getElementById('menuSection');
  if (!controls || !menu) return;

  const searchInput = document.getElementById('searchInput');
  const update = () => {
    // Multi-page: the Menu page has no hero above it, so the bar shows straight away.
    if (isMultiPage()) return controls.classList.remove('awaiting-scroll');
    const canScrollPast = document.documentElement.scrollHeight - window.innerHeight > MENU_REVEAL_SCROLL_Y;
    // Never hide the bar while someone is using it or has an active search.
    const inUse = controls.contains(document.activeElement) || Boolean(searchInput?.value);
    controls.classList.toggle('awaiting-scroll', canScrollPast && !inUse && window.scrollY <= MENU_REVEAL_SCROLL_Y);
  };
  update();
  window.addEventListener('scroll', update, { passive: true });
  controls.addEventListener('focusout', update);

  document.querySelectorAll('a[href="#menuSection"]').forEach(link => {
    link.addEventListener('click', event => {
      event.preventDefault();
      controls.classList.remove('awaiting-scroll');
      // Land the menu heading just below the sticky search bar (its real height, not a guess). While the
      // category row is folded away, leave room for it: it opens again on the next scroll up.
      const shell = controls.querySelector('.category-scroll-shell');
      const folded = shell?.classList.contains('is-collapsed') ? shell.scrollHeight - shell.offsetHeight + 10 : 0;
      const stickyBottom = (parseFloat(getComputedStyle(controls).top) || 0) + controls.offsetHeight + folded;
      const target = menu.getBoundingClientRect().top + window.scrollY - stickyBottom - 16;
      smoothScrollTo(Math.max(0, target));
    });
  });
}

// The heading fades out as it slides under the search bar, so the bar never cuts "OUR MENU" in half.
function setupMenuHeading() {
  const heading = document.querySelector('#menuSection .section-header');
  const controls = document.querySelector('.controls-wrapper');
  const bar = controls?.querySelector('.controls-container');
  if (!heading || !bar) return;
  const update = () => {
    const showing = !controls.matches('.awaiting-scroll, .past-menu');
    heading.classList.toggle('is-under-bar', showing && heading.firstElementChild.getBoundingClientRect().top < bar.getBoundingClientRect().bottom);
  };
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update, { passive: true });
  new ResizeObserver(update).observe(bar);
  // The bar moves for a moment after the scroll that opened or closed it.
  controls.addEventListener('transitionend', update);
  update();
}

// ABOUT / CONTACT links glide to their sections (same easing as the menu link), and the
// top nav + phone bar highlight whichever part of the page is on screen.
function setupSectionNav() {
  const header = document.querySelector('.header');
  // About covers the "Our place" band, the about text and the photo gallery.
  const sections = {
    about: document.getElementById('placeBand'),
    contact: document.getElementById('contactSection'),
  };
  document.querySelectorAll('a[href="#placeBand"], a[href="#gallerySection"], a[href="#aboutSection"], a[href="#storiesSection"], a[href="#contactSection"]').forEach(link => {
    link.addEventListener('click', event => {
      const section = document.querySelector(link.getAttribute('href'));
      if (!section) return;
      event.preventDefault();
      const offset = (header?.offsetHeight || 0) + 12;
      smoothScrollTo(Math.max(0, section.getBoundingClientRect().top + window.scrollY - offset));
    });
  });

  document.getElementById('backToTop')?.addEventListener('click', () => smoothScrollTo(0));

  const spyLinks = [...document.querySelectorAll('[data-spy]')];
  let activeKey = null;
  const setActive = key => {
    spyLinks.forEach(link => link.classList.toggle('active', link.dataset.spy === key));
    if (key !== activeKey) { activeKey = key; document.querySelectorAll('.glass-nav').forEach(nav => placeGlassIndicator(nav, true)); }
  };
  setSpyActive = setActive;
  // Keep the glass bubble glued to the active item when the layout changes.
  const replace = () => document.querySelectorAll('.glass-nav').forEach(nav => placeGlassIndicator(nav, false));
  window.addEventListener('resize', replace, { passive: true });
  document.fonts?.ready.then(replace);
  const menu = document.getElementById('menuSection');
  const pick = () => {
    // The section crossing a line ~40% down the screen wins; the page bottom counts as Contact.
    const line = window.innerHeight * 0.4;
    const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    let key = 'home';
    if (document.documentElement.dataset.story) key = 'about'; // the story pages belong to About
    else if (isMultiPage()) key = currentPage();
    else {
      if (menu && menu.getBoundingClientRect().top <= line) key = 'menu';
      if (sections.about && sections.about.getBoundingClientRect().top <= line) key = 'about';
      if ((sections.contact && sections.contact.getBoundingClientRect().top <= line) || atBottom) key = 'contact';
    }
    setActive(key);
    // Hide the sticky search / category bar once the whole menu is above it.
    const controls = document.querySelector('.controls-wrapper');
    if (controls && menu) {
      const past = menu.getBoundingClientRect().bottom < (header?.offsetHeight || 0) + controls.offsetHeight + 24;
      const hide = past && !controls.contains(document.activeElement);
      controls.classList.toggle('past-menu', hide);
      // Bring the full header back (NEWFORM, account, cart) when the search bar leaves.
      if (hide) {
        header?.classList.remove('is-mobile-collapsed');
        controls.classList.remove('header-collapsed');
        document.getElementById('compactBrandLogo')?.classList.remove('visible');
      }
    }
  };
  let queued = false;
  window.addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; pick(); });
  }, { passive: true });
  pick();
}

// Scroll reveals: elements marked .reveal (plus About/Contact cards) fade and rise into
// place the first time they come on screen. Without IntersectionObserver, or with reduced
// motion, everything is simply shown.
function setupScrollReveal() {
  const extra = document.querySelectorAll('.about-copy > p, .about-facts, .about-highlights .info-card, .contact-card');
  extra.forEach((element, index) => {
    element.classList.add('reveal');
    element.style.setProperty('--i', String(index % 4));
  });
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    revealObserver = new IntersectionObserver(entries => entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-in');
      revealObserver.unobserve(entry.target);
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.12 });
    document.documentElement.classList.add('reveal-ready');
  }
  observeReveal(document.querySelectorAll('.reveal, .gallery-item'));
}

let revealObserver = null;
// Also used for gallery photos rendered later from the database.
function observeReveal(elements) {
  elements.forEach(element => (revealObserver ? revealObserver.observe(element) : element.classList.add('is-in')));
}

// Gallery: photos come from the gallery_photos table (admins manage them in Settings); the
// six bundled photos in the HTML stay if the backend can't be reached. Tap a photo to open it
// full size; arrows, keyboard (left/right/Esc) and swipe move between photos; tapping the dark
// backdrop closes it.
function setupGallery() {
  const grid = document.querySelector('.gallery-grid');
  const dialog = document.getElementById('galleryLightbox');
  if (!grid) return;
  loadGalleryPhotos(grid).catch(error => console.warn('Gallery photos not loaded:', error.message));
  if (!dialog || typeof dialog.showModal !== 'function') return;
  const image = document.getElementById('lightboxImage');
  const caption = document.getElementById('lightboxCaption');
  const count = document.getElementById('lightboxCount');
  const items = () => [...grid.querySelectorAll('.gallery-item')];
  let index = 0;

  const show = (next, direction = 0) => {
    const list = items();
    if (!list.length) return;
    index = (next + list.length) % list.length;
    const item = list[index];
    const thumb = item.querySelector('img');
    image.classList.remove('is-shown');
    image.style.setProperty('--from', `${direction * 40}px`);
    // Show the already-loaded thumbnail at once, then swap to the full-size photo.
    image.src = thumb.currentSrc || thumb.src;
    image.alt = thumb.alt;
    const full = new Image();
    full.onload = () => { if (items()[index] === item) image.src = full.src; };
    // Largest candidate in the thumbnail's srcset (the build rewrites srcset paths, not data-*).
    full.src = (thumb.getAttribute('srcset') || '').split(',').pop().trim().split(/\s+/)[0] || thumb.src;
    caption.textContent = thumb.alt;
    count.textContent = `${index + 1} / ${list.length}`;
    requestAnimationFrame(() => image.classList.add('is-shown'));
  };

  grid.addEventListener('click', event => {
    const item = event.target.closest('.gallery-item');
    if (!item) return;
    show(items().indexOf(item));
    dialog.showModal();
    document.documentElement.classList.add('lightbox-open');
  });
  dialog.addEventListener('close', () => {
    document.documentElement.classList.remove('lightbox-open');
    items()[index]?.focus({ preventScroll: true });
  });
  dialog.querySelector('.lightbox-close').addEventListener('click', () => dialog.close());
  dialog.querySelector('.lightbox-prev').addEventListener('click', () => show(index - 1, -1));
  dialog.querySelector('.lightbox-next').addEventListener('click', () => show(index + 1, 1));
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') { event.preventDefault(); show(index - 1, -1); }
    if (event.key === 'ArrowRight') { event.preventDefault(); show(index + 1, 1); }
  });

  let touchX = null;
  dialog.addEventListener('touchstart', event => { touchX = event.touches[0].clientX; }, { passive: true });
  dialog.addEventListener('touchend', event => {
    if (touchX === null) return;
    const dx = event.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 45) show(index + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  }, { passive: true });
}

const GALLERY_URL = /^(https:\/\/[^\s"'<>]+|gallery\/[a-z0-9-]+\.webp)$/;

async function loadGalleryPhotos(grid) {
  if (!isSupabaseConfigured) return;
  const { data, error } = await supabase.from('gallery_photos')
    .select('id,image_url,thumb_url,caption,width,height')
    .order('sort_order').order('created_at');
  // Backend unavailable (or not migrated yet): keep the bundled photos.
  if (error || !Array.isArray(data)) return;
  const photos = data.filter(photo => GALLERY_URL.test(photo.image_url) && GALLERY_URL.test(photo.thumb_url));
  const empty = photos.length === 0;
  // No photos: hide the gallery and every link that points at it.
  document.getElementById('gallerySection').hidden = empty;
  document.querySelectorAll('a[href="#gallerySection"]').forEach(link => { link.hidden = empty; });
  if (empty) { grid.replaceChildren(); return; }
  grid.innerHTML = photos.map((photo, index) => {
    const label = escapeHTML(photo.caption || 'Newform restaurant photo');
    const width = Number(photo.width) || 1600, height = Number(photo.height) || 1067;
    return `
        <button type="button" class="gallery-item" style="--i:${index % 6}" aria-label="Open photo: ${label}">
          <img src="${escapeHTML(photo.thumb_url)}" srcset="${escapeHTML(photo.thumb_url)} 800w, ${escapeHTML(photo.image_url)} ${Math.max(width, 801)}w" sizes="(max-width: 900px) 50vw, 33vw" alt="${label}" width="${width}" height="${height}" loading="lazy" decoding="async">
          ${photo.caption ? `<span class="gallery-caption">${escapeHTML(photo.caption)}</span>` : ''}
        </button>`;
  }).join('');
  observeReveal(grid.querySelectorAll('.gallery-item'));
}

// Liquid-glass nav: one bubble sits under the active item and glides (with a brief
// stretch, like liquid) when the active section changes.
function placeGlassIndicator(nav, animate) {
  const indicator = nav.querySelector('.glass-indicator');
  const active = nav.querySelector('[data-spy].active');
  if (!indicator) return;
  if (!active || !active.offsetWidth) { indicator.style.opacity = '0'; return; }
  const navBox = nav.getBoundingClientRect(), box = active.getBoundingClientRect();
  const x = box.left - navBox.left - nav.clientLeft;
  const first = indicator.style.opacity !== '1';
  indicator.style.setProperty('--glass-x', `${x}px`);
  indicator.style.setProperty('--glass-w', `${box.width}px`);
  indicator.style.opacity = '1';
  // No glide on the very first placement; transitions switch on afterwards.
  if (first) { requestAnimationFrame(() => indicator.classList.add('is-ready')); return; }
  if (animate) stretchPill(indicator);
}

// The liquid squash-and-stretch shared by the nav bubble and the portion pills (CSS: .is-moving).
function stretchPill(element) {
  if (!element || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  element.classList.remove('is-moving');
  void element.offsetWidth; // restart the stretch
  element.classList.add('is-moving');
  clearTimeout(element._stretchTimer);
  element._stretchTimer = setTimeout(() => element.classList.remove('is-moving'), 320);
}

// "Open now" line in Contact, from the 11 am – 11 pm daily hours in India time.
function updateClosedNotice() {
  const notice = document.getElementById('shopClosedNotice');
  if (!notice) return;
  const status = ordering.getShop();
  notice.hidden = status.open;
  notice.querySelector('span').textContent = status.manual
    ? "We're not taking online orders right now. Please check back soon."
    : `We're closed right now. Online orders open again at ${OPENS_AT}, browse the menu meanwhile.`;
}

function updateOpenStatus() {
  const target = document.getElementById('openStatus');
  if (!target) return;
  // Same rule the menu and the server use (hours + the admin's override).
  const status = ordering.getShop();
  target.classList.toggle('is-open', status.open);
  target.textContent = status.message;
}

let smoothScrollFrame = 0;

function smoothScrollTo(targetY) {
  cancelAnimationFrame(smoothScrollFrame);
  const startY = window.scrollY;
  const distance = targetY - startY;
  if (Math.abs(distance) < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    window.scrollTo({ top: targetY, behavior: 'instant' });
    return;
  }

  // Longer trips get a little more time, capped so it never feels sluggish.
  const duration = Math.min(1100, 520 + Math.abs(distance) * 0.35);
  const easeInOutCubic = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const categories = document.querySelector('.category-scroll-shell');
  // Stop the mobile scroll handler from collapsing the tabs mid-glide.
  if (categories) categories.dataset.revealUntil = String(performance.now() + duration + 150);

  const stop = () => {
    cancelAnimationFrame(smoothScrollFrame);
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
  };
  // Hand control back immediately if the user scrolls during the glide.
  window.addEventListener('wheel', stop, { passive: true, once: true });
  window.addEventListener('touchstart', stop, { passive: true, once: true });

  const startTime = performance.now();
  const step = now => {
    const progress = Math.min(1, (now - startTime) / duration);
    // 'instant' bypasses the CSS scroll-behavior: smooth, which would fight each frame.
    window.scrollTo({ top: startY + distance * easeInOutCubic(progress), behavior: 'instant' });
    if (progress < 1) smoothScrollFrame = requestAnimationFrame(step);
    else stop();
  };
  smoothScrollFrame = requestAnimationFrame(step);
}

function setupImageParallax() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const isTouchDevice = window.matchMedia('(pointer: coarse)').matches || window.innerWidth <= 768;
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const isLowPower = Boolean(connection?.saveData) || (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
  if (isLowPower) document.documentElement.classList.add('low-power-motion');
  let frameQueued = false;
  let lastUpdate = 0;
  const updateParallax = () => {
    frameQueued = false;
    const now = performance.now();
    // Cap touch devices to ~20 calculations per second; CSS interpolation keeps it smooth.
    if (isTouchDevice && now - lastUpdate < (isLowPower ? 80 : 50)) return;
    lastUpdate = now;
    const viewportCenter = window.innerHeight / 2;
    const heroDish = document.querySelector('.center-dish-wrapper');
    const heroRange = isTouchDevice ? 18 : 22;
    const cardRange = isTouchDevice ? 12 : 14;
    if (heroDish) heroDish.style.setProperty('--hero-parallax-y', `${Math.max(-heroRange, Math.min(heroRange, window.scrollY * -0.06))}px`);
    document.querySelectorAll('.card-img').forEach(image => {
      const rect = image.getBoundingClientRect();
      const distance = (viewportCenter - (rect.top + rect.height / 2)) / window.innerHeight;
      image.style.setProperty('--image-parallax-y', `${Math.max(-cardRange, Math.min(cardRange, distance * (isTouchDevice ? 24 : 28)))}px`);
    });
  };
  const queueUpdate = () => {
    if (!frameQueued) { frameQueued = true; requestAnimationFrame(updateParallax); }
  };
  window.addEventListener('scroll', queueUpdate, { passive: true });
  window.addEventListener('resize', queueUpdate);
  queueUpdate();
}

function calculateCartTotals() {
  const subtotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const tax = Math.round(subtotal * 0.05);
  return { subtotal, tax, total: subtotal + tax };
}

function setupFeaturedDishOrder() {
  const logo = document.querySelector('.hero-shop-logo');
  let logoTapTimer;
  logo?.addEventListener('click', () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    clearTimeout(logoTapTimer);
    logo.classList.add('is-tapped');
    logoTapTimer = setTimeout(() => logo.classList.remove('is-tapped'), 650);
  });
  const orderButton = document.getElementById('heroOrderNowBtn');
  const portionButtons = document.querySelectorAll('[data-hero-portion]');
  portionButtons.forEach(button => button.addEventListener('click', () => {
    const item = featuredDish(menuItems);
    if (!item) return;
    selectedPortions[item.id] = button.dataset.heroPortion;
    renderMenu();
  }));
  if (orderButton) orderButton.addEventListener('click', event => {
    if (orderButton.disabled) return;
    const item = featuredDish(menuItems);
    if (item) window.addToCart(item.id, event);
  });
  updateFeaturedDish();
}

function updateFeaturedDish() {
  const item = featuredDish(menuItems);
  const portion = item ? selectedPortions[item.id] || 'quarter' : 'quarter';
  const price = featuredPrice(item, portion);
  const priceElement = document.getElementById('heroFeaturedPrice');
  const selector = document.querySelector('.hero-portion-selector');
  const button = document.getElementById('heroOrderNowBtn');
  if (!priceElement || !selector || !button) return;
  selector.hidden = !item || item.portionType !== 'multi';
  selector.style.display = selector.hidden ? 'none' : '';
  const heroOffset = portion === 'quarter' ? '0%' : portion === 'half' ? '100%' : '200%';
  if (selector.style.getPropertyValue('--hero-portion-offset') !== heroOffset) stretchPill(selector);
  selector.style.setProperty('--hero-portion-offset', heroOffset);
  selector.setAttribute('aria-label', `Choose ${item?.name || 'featured dish'} portion`);
  selector.querySelectorAll('button').forEach(el => {
    el.classList.toggle('active', el.dataset.heroPortion === portion);
    el.setAttribute('aria-pressed', String(el.dataset.heroPortion === portion));
    el.disabled = featuredPrice(item,el.dataset.heroPortion) === null;
  });
  // Closed: say so on the button (same wording as the menu cards) instead of a silent, dead "Order now".
  const shop = ordering.getShop();
  button.disabled = price === null || !shop.open;
  button.classList.toggle('is-closed', !shop.open);
  button.textContent = shop.open ? 'ORDER NOW' : shop.button;
  if (price === null) { cancelAnimationFrame(priceElement._priceAnimationFrame); priceElement.textContent = 'Unavailable'; }
  else animatePrice(priceElement, price, {hero:true});
  if (item) {
    document.querySelector('.current-dish-label').textContent = item.name;
  }
}

function openAccountModal() { document.getElementById('overlay').classList.add('active'); document.getElementById('accountModal').classList.add('active'); renderAccount(); }

// Phones: the account sheet can be dragged down by its handle/header to close.
function setupSheetDrag(sheet, onClose) {
  if (!sheet) return;
  let startY = null, dragged = 0;
  const grab = sheet.querySelectorAll('.sheet-handle, .modal-header, [data-sheet-grab-zone]');
  const end = () => {
    if (startY === null) return;
    sheet.classList.remove('is-dragging');
    if (dragged > 90) onClose();
    sheet.style.removeProperty('--sheet-drag');
    startY = null; dragged = 0;
  };
  grab.forEach(element => {
    element.addEventListener('pointerdown', event => {
      if (!matchMedia('(max-width: 768px)').matches || event.target.closest('button')) return;
      startY = event.clientY; dragged = 0;
      sheet.classList.add('is-dragging');
      element.setPointerCapture(event.pointerId);
    });
    element.addEventListener('pointermove', event => {
      if (startY === null) return;
      dragged = Math.max(0, event.clientY - startY);
      sheet.style.setProperty('--sheet-drag', `${dragged}px`);
    });
    element.addEventListener('pointerup', end);
    element.addEventListener('pointercancel', end);
  });
}
function closeAccountModal() { document.getElementById('overlay').classList.remove('active'); document.getElementById('accountModal').classList.remove('active'); }

function openOrdersModal() { document.getElementById('overlay').classList.add('active'); document.getElementById('ordersModal').classList.add('active'); ordering.renderOrders().catch(error => showToast(error.message, 'error')); }
function closeOrdersModal() { document.getElementById('overlay').classList.remove('active'); document.getElementById('ordersModal').classList.remove('active'); }

function renderAccount() { return ordering.renderAccount().catch(error => showToast(error.message, 'error')); }
function placeOrder() { return ordering.placeOrder(); }

// Toast notification helper
function showToast(message, tone = 'info') {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const restack = () => Array.from(container.children).reverse().forEach((el,index) => {
    el.style.setProperty('--toast-depth', index);
    el.style.zIndex = String(3-index);
  });
  while (container.children.length >= 3) container.firstElementChild.remove();

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  const icon = document.createElement('i');
  icon.className = tone === 'error' ? 'fa-solid fa-circle-exclamation toast-status-icon is-error' : 'fa-solid fa-circle-check toast-status-icon';
  if (tone === 'error') toast.classList.add('toast-error');
  const text = document.createElement('span');
  text.className = 'toast-message';
  text.textContent = message;
  const closeButton = document.createElement('button');
  closeButton.className = 'toast-close';
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Dismiss notification');
  closeButton.innerHTML = '<i class="fa-solid fa-xmark"></i>';
  toast.append(icon, text, closeButton);
  container.appendChild(toast);
  restack();

  const dismiss = () => {
    clearTimeout(timer);
    toast.classList.add('is-leaving');
    setTimeout(() => { toast.remove(); restack(); }, 260);
  };
  closeButton.addEventListener('click', dismiss);
  const timer = setTimeout(() => {
    dismiss();
  }, 3000);
}

// Register PWA Service Worker
function registerServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js')
      .then(() => console.log('NEWFORM Service Worker registered'))
      .catch(err => console.log('SW reg failed', err));
  }
}
