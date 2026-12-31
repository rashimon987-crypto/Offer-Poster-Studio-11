const SUPABASE_URL = 'https://peftmuasykbcrhtkhhjf.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBlZnRtdWFzeWtiY3JodGtoaGpmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU3MzkzMTIsImV4cCI6MjEwMTMxNTMxMn0.oiFn_41F-jBxK8tizA3qPoC1UPJPC72SvNxyxiUlhGY';

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// ===== Google Sign-In =====
// The "Continue with Google" button below uses Supabase's built-in OAuth redirect flow
// (sb.auth.signInWithOAuth). With this flow, the Google Client ID/Secret are configured
// ONCE in your Supabase project dashboard — NOT here in the HTML:
//   Supabase Dashboard → Authentication → Providers → Google → paste your Client ID
//   and Client Secret from Google Cloud Console, then Save.
// You do NOT need to edit this file for that to work.
//
// GOOGLE_CLIENT_ID below is ONLY used if you later add the native Google "Sign in with
// Google" button / One Tap widget (google.accounts.id.initialize) instead of the redirect
// flow — paste your OAuth Client ID from https://console.cloud.google.com/apis/credentials
// here if you do that. Leave the placeholder as-is otherwise; it is not required.
const GOOGLE_CLIENT_ID = 'YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com';

// ===== Razorpay =====
// Paste your Razorpay Key ID (starts with rzp_test_ or rzp_live_) from
// https://dashboard.razorpay.com/app/keys — this "Key ID" is public and safe to put in
// client-side code, same as it would appear in Razorpay's own checkout examples.
//
// ⚠️ Your Razorpay Key SECRET must NEVER go in this file or any other client-side code —
// it is not needed for the checkout flow used here (see activatePlanAfterPayment below for
// the automatic-activation tradeoff this implies).
const RAZORPAY_KEY_ID = 'rzp_test_YOUR_KEY_ID';

async function authSignUp(email, password, shopName) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { shop_name: shopName || 'My Shop' } } });
  if (error) throw error;
  return data;
}
async function authSignIn(email, password) {
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}
async function authSignOut() { await sb.auth.signOut(); }
async function authSendPasswordReset(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.href });
  if (error) throw error;
}
// Redirects to Google's sign-in page and back — Supabase exchanges the result for a
// session automatically, so boot() picks it up on the next load exactly like an email
// login. Requires the Google provider to be enabled in the Supabase dashboard (see the
// GOOGLE_CLIENT_ID comment above).
async function signInWithGoogle() {
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.href }
  });
  if (error) toast(error.message, true);
}
function toggleEmailAuthForm() {
  const form = document.getElementById('emailAuthForm');
  const link = document.getElementById('emailToggleLink');
  const showing = form.style.display !== 'none';
  form.style.display = showing ? 'none' : 'block';
  link.textContent = showing ? 'Sign in with email instead' : 'Hide email sign-in';
}
async function getCurrentUser() { const { data } = await sb.auth.getUser(); return data?.user || null; }
async function getCurrentProfile() {
  const user = await getCurrentUser(); if (!user) return null;
  const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).single();
  if (error) {
    if (error.code !== 'PGRST116') console.error(error);
    return null;
  }
  return data;
}
// Email signup passes shop_name as user metadata, which a Supabase trigger normally turns
// into a profiles row. Google sign-in has no such step, so a first-time Google user would
// otherwise be stuck authenticated-but-profile-less. This creates a minimal profile row
// on the fly using whatever Google gave us, so Google sign-in works without any database
// changes on your end.
async function ensureProfileExists(user) {
  const shopName = user.user_metadata?.full_name || user.user_metadata?.name || (user.email ? user.email.split('@')[0] : 'My Shop');
  const { data, error } = await sb.from('profiles').insert({ id: user.id, email: user.email, shop_name: shopName, plan: 'free' }).select().single();
  if (error) { console.error('Could not auto-create profile:', error); return null; }
  return data;
}

async function uploadFile(bucket, file, pathPrefix) {
  const ext = file.name.split('.').pop();
  const path = `${pathPrefix ? pathPrefix + '/' : ''}${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from(bucket).upload(path, file, { cacheControl: '3600', upsert: false });
  if (error) throw error;
  return sb.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}
function toast(msg, isError) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.style.background = isError ? '#C4402A' : '#132420';
  t.classList.add('show'); clearTimeout(window._toastT);
  window._toastT = setTimeout(() => t.classList.remove('show'), 2200);
}
function fmtDate(iso) { if (!iso) return '—'; return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
function fmtMoney(n) { return '₹' + Number(n || 0).toLocaleString('en-IN'); }
function escapeHtml(s) { return (s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function uid() { return crypto.randomUUID ? crypto.randomUUID() : 'id_' + Math.random().toString(36).slice(2); }
function todayStr() { return new Date().toISOString().slice(0, 10); }

let STATE = {
  user: null, profile: null, currentScreen: 'auth', authMode: 'login',
  marketplaceCat: 'all', marketplaceTag: 'all', dashTab: 'all',
  templates: [], categories: [], stickers: [], products: [], settings: {}, favorites: [],
  editor: null
};

// ===== View mode (mobile app layout vs desktop site layout) =====
// desktopOverride: null = auto (follow real window width), true = forced desktop,
// false = forced mobile. The toggle button lets you preview the desktop design on a
// phone (or the mobile design on a desktop) regardless of your actual screen width —
// auto-detection alone isn't enough since phones can't just "become" 1280px wide.
let desktopOverride = null;
const DESKTOP_BREAKPOINT = 900;
function isDesktopViewActive() {
  return desktopOverride === null ? window.innerWidth >= DESKTOP_BREAKPOINT : desktopOverride;
}
function applyViewMode() {
  const desktop = isDesktopViewActive();
  document.body.classList.toggle('desktop-view', desktop);
  const meta = document.querySelector('meta[name="viewport"]');
  if (meta) {
    if (desktopOverride === true && window.innerWidth < DESKTOP_BREAKPOINT) {
      // Forcing desktop layout on a physically narrow screen: widen the virtual
      // viewport so the full desktop design is visible (pinch-zoom/scroll to see it),
      // the same trick browsers use for "Request Desktop Site".
      meta.setAttribute('content', 'width=1280');
    } else {
      meta.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no');
    }
  }
  const btn = document.getElementById('viewModeToggle');
  if (btn) btn.textContent = desktop ? '📱 Mobile View' : '🖥️ Desktop View';
}
function toggleDesktopView() {
  desktopOverride = !isDesktopViewActive();
  applyViewMode();
}
window.addEventListener('resize', () => { if (desktopOverride === null) applyViewMode(); });
applyViewMode();

async function boot() {
  const user = await getCurrentUser();
  if (!user) { showLanding(); return; }
  try { await sb.rpc('expire_plans'); } catch (e) { /* non-fatal */ }
  let profile = await getCurrentProfile();
  if (!profile) { profile = await ensureProfileExists(user); }
  if (!profile) { showAuth(); return; }
  if (profile.suspended) {
    toast('Your account has been suspended. Contact support.', true);
    await authSignOut(); showAuth(); return;
  }
  STATE.user = user; STATE.profile = profile;
  expireLocalPlan();
  await loadSharedData();
  enterApp();
}
async function loadSharedData() {
  const [cats, tpls, stickers, products, settingsRow, favs] = await Promise.all([
    sb.from('categories').select('*').order('label'),
    sb.from('templates').select('*').eq('enabled', true).order('created_at', { ascending: false }),
    sb.from('store_assets').select('*').eq('enabled', true).in('type', ['sticker', 'badge', 'festival_decoration', 'offer_label', 'price_tag']),
    sb.from('products').select('*').order('created_at', { ascending: false }),
    sb.from('settings').select('*').eq('id', 1).single(),
    sb.from('favorites').select('template_id').eq('user_id', STATE.user.id)
  ]);
  STATE.categories = cats.data || [];
  STATE.templates = tpls.data || [];
  STATE.stickers = stickers.data || [];
  STATE.products = products.data || [];
  STATE.settings = settingsRow.data || {};
  try { // plans are managed in Admin → Plans; if the table is missing/empty the built-in plans below are used
    const pr = await sb.from('plans').select('*').eq('active', true).order('sort');
    if (!pr.error && pr.data && pr.data.length) {
      PLAN_DURATIONS.length = 0;
      pr.data.forEach(r => PLAN_DURATIONS.push({ id: r.id, label: r.name, months: r.months || 1, price: Number(r.price), note: r.note || '', badge: !!r.badge, download_limit: r.download_limit, video_limit: r.video_limit }));
    } else {
      PLAN_DURATIONS.forEach(d => { const v = Number(STATE.settings['price_' + d.id]); if (v > 0) d.price = v; });
    }
  } catch (e) { /* plans stay as coded */ }
  STATE.favorites = (favs.data || []).map(f => f.template_id);

  if (!STATE.settings.demo_templates_seeded) {
    try {
      await sb.rpc('ensure_seed_templates');
      const [retryTpls, retrySettings] = await Promise.all([
        sb.from('templates').select('*').eq('enabled', true).order('created_at', { ascending: false }),
        sb.from('settings').select('*').eq('id', 1).single()
      ]);
      STATE.templates = retryTpls.data || [];
      STATE.settings = retrySettings.data || STATE.settings;
    } catch (e) { console.warn('Auto-seed skipped:', e.message); }
  }
}
function showAuth() {
  document.getElementById('screen-landing').classList.remove('active');
  document.getElementById('screen-auth').classList.add('active');
  document.getElementById('mainShell').style.display = 'none';
  document.getElementById('bottomNav').style.display = 'none';
  renderNavCta();
}
function showLanding() {
  document.getElementById('screen-auth').classList.remove('active');
  document.getElementById('screen-landing').classList.add('active');
  document.getElementById('mainShell').style.display = 'none';
  document.getElementById('bottomNav').style.display = 'none';
  renderFeaturesGrid('landingFeaturesGrid');
  renderLandingCategories('landingCatGrid');
  renderFestivalCategories('landingFestivalGrid');
  renderPricingCards('landingPricingGrid', { mode: 'landing' });
  renderSiteFooter('landingFooter');
  renderNavCta();
}
function enterApp() {
  document.getElementById('screen-auth').classList.remove('active');
  document.getElementById('screen-landing').classList.remove('active');
  document.getElementById('mainShell').style.display = 'block';
  document.getElementById('bottomNav').style.display = 'flex';
  document.getElementById('avatarChip').textContent = (STATE.profile.shop_name || 'U').charAt(0).toUpperCase();
  renderNavCta();
  goto('home');
}

// ===== Desktop navbar + marketing sections (additive; used by screen-landing and,
// for logged-in desktop visitors, appended to the bottom of screen-home) =====
function renderNavCta() {
  const el = document.getElementById('navCtaArea'); if (!el) return;
  if (STATE.user && STATE.profile) {
    el.innerHTML = `<button class="btn btn-outline btn-sm" onclick="goto('dashboard')">👤 ${escapeHtml(STATE.profile.shop_name || 'Profile')}</button>
      <button class="btn btn-primary btn-sm" onclick="handleNavCreate()">Create Poster</button>`;
  } else {
    el.innerHTML = `<button class="btn btn-outline btn-sm" onclick="showAuth();setAuthMode('login')">Login</button>
      <button class="btn btn-primary btn-sm" onclick="showAuth();setAuthMode('signup')">Get Started</button>`;
  }
}
function handleNavHome() { if (STATE.user) { goto('home'); } else { showLanding(); } }
function handleNavTemplates() { if (STATE.user) { goto('marketplace'); } else { showPublicScreen('templates'); } }
function handleNavCreate() { if (STATE.user) { startBlankPoster(); } else { showAuth(); setAuthMode('signup'); } }
function handleNavFeatures() { showPublicScreen('features'); }
function handleNavPricing() { showPublicScreen('pricing'); }
function handleNavContact() { showPublicScreen('contact'); }
function scrollToSection(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

// ===== In-file "pages": Templates / Features / Pricing / Contact / Privacy / Terms.
// These behave like real separate pages (their own screen, own scroll position, a Back
// button, and a URL hash you can share/bookmark) but never leave this one HTML file. =====
const PUBLIC_SCREENS = ['templates', 'features', 'pricing', 'contact', 'privacy', 'terms'];
let screenBeforePublic = null;
function showPublicScreen(name) {
  if (!PUBLIC_SCREENS.includes(name)) return;
  if (STATE.currentScreen && STATE.currentScreen !== 'pub') screenBeforePublic = { user: !!STATE.user, screen: STATE.currentScreen };
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById('screen-pub-' + name).classList.add('active');
  document.getElementById('mainShell').style.display = 'none';
  document.getElementById('bottomNav').style.display = 'none';
  STATE.currentScreen = 'pub';
  window.scrollTo(0, 0);
  history.replaceState(null, '', '#' + name);
  if (name === 'templates') { renderLandingCategories('pubTemplatesGrid'); renderFestivalCategories('pubFestivalGrid'); renderSiteFooter('pubTemplatesFooter'); }
  if (name === 'features') { renderFeaturesGrid('pubFeaturesGrid'); renderSiteFooter('pubFeaturesFooter'); }
  if (name === 'pricing') { renderPricingCards('pubPricingGrid', { mode: STATE.user ? 'home' : 'landing' }); renderSiteFooter('pubPricingFooter'); }
  if (name === 'contact') { renderSiteFooter('pubContactFooter'); }
  if (name === 'privacy') { renderSiteFooter('pubPrivacyFooter'); }
  if (name === 'terms') { renderSiteFooter('pubTermsFooter'); }
}
function closePublicScreen() {
  history.replaceState(null, '', location.pathname);
  if (STATE.user) {
    document.getElementById('mainShell').style.display = 'block';
    goto((screenBeforePublic && screenBeforePublic.user) ? screenBeforePublic.screen : 'home');
  } else {
    showLanding();
  }
}

const MARKETING_FEATURES = [
  { ic: '🖼️', title: 'Poster Maker', desc: 'Design offer posters visually — no design skill needed.' },
  { ic: '🎨', title: 'Ready Templates', desc: 'Dozens of ready-made layouts for every occasion.' },
  { ic: '🛒', title: 'Supermarket Offers', desc: 'Built for grocery, supermarket & retail price tags.' },
  { ic: '📱', title: 'WhatsApp Sharing', desc: 'Export and share straight to WhatsApp status or groups.' },
  { ic: '📸', title: 'Multiple Photos', desc: 'Add multiple product photos in one clean layout.' },
  { ic: '✨', title: 'Premium Designs', desc: 'Unlock premium templates and festival specials.' },
  { ic: '⬇️', title: 'High Quality Download', desc: 'Export sharp, high-resolution PNG or JPG posters.' },
  { ic: '📲', title: 'Social Media Ready', desc: 'Perfectly sized for Instagram, Facebook & Status.' }
];
function renderFeaturesGrid(containerId) {
  const el = document.getElementById(containerId); if (!el) return;
  el.innerHTML = MARKETING_FEATURES.map(f => `
    <div class="feature-card"><div class="fic">${f.ic}</div><h3>${escapeHtml(f.title)}</h3><p>${escapeHtml(f.desc)}</p></div>
  `).join('');
}

const MARKETING_CATEGORIES = [
  { icon: '1️⃣', label: '1 Photo' }, { icon: '2️⃣', label: '2 Photos' }, { icon: '4️⃣', label: '4 Photos' },
  { icon: '6️⃣', label: '6 Photos' }, { icon: '9️⃣', label: '9 Photos' }, { icon: '🔟', label: '12 Photos' },
  { icon: '🛒', label: 'Supermarket' }, { icon: '🎉', label: 'Festival' }, { icon: '🍔', label: 'Food' },
  { icon: '📱', label: 'Electronics' }, { icon: '👗', label: 'Fashion' },
  { icon: '🥦', label: 'Grocery' }, { icon: '🍽️', label: 'Restaurant' }, { icon: '🍞', label: 'Bakery' },
  { icon: '☕', label: 'Cafe' }, { icon: '👕', label: 'Clothing' }, { icon: '💍', label: 'Jewellery' },
  { icon: '📲', label: 'Mobile Shop' }, { icon: '🛋️', label: 'Furniture' }, { icon: '🏠', label: 'Interior' },
  { icon: '👟', label: 'Footwear' }, { icon: '💄', label: 'Cosmetics' }, { icon: '💇', label: 'Beauty Salon' },
  { icon: '🏨', label: 'Hotel' }, { icon: '💊', label: 'Pharmacy' }, { icon: '🔧', label: 'Hardware' },
  { icon: '🧺', label: 'Home Appliances' }, { icon: '🚗', label: 'Automobile' }, { icon: '🏘️', label: 'Real Estate' },
  { icon: '🏸', label: 'Sports Shop' }, { icon: '✏️', label: 'Stationery' }, { icon: '🎁', label: 'Gift Shop' }
];
function renderLandingCategories(containerId) {
  const el = document.getElementById(containerId); if (!el) return;
  el.innerHTML = MARKETING_CATEGORIES.map(c => `
    <div class="cat-tile" onclick="showAuth();setAuthMode('signup')"><div class="ic">${c.icon}</div><span>${escapeHtml(c.label)}</span></div>
  `).join('');
}
const FESTIVAL_CATEGORIES = [
  { icon: '🪔', label: 'Diwali' }, { icon: '🎨', label: 'Holi' }, { icon: '🌙', label: 'Eid' },
  { icon: '🎄', label: 'Christmas' }, { icon: '🌾', label: 'Onam' }, { icon: '🌿', label: 'Vishu' },
  { icon: '🌻', label: 'Pongal' }, { icon: '🐘', label: 'Ganesh Chaturthi' }, { icon: '🪅', label: 'Navratri' },
  { icon: '🏹', label: 'Dussehra' }, { icon: '🎗️', label: 'Raksha Bandhan' }, { icon: '🇮🇳', label: 'Independence Day' },
  { icon: '🇮🇳', label: 'Republic Day' }, { icon: '🎊', label: 'New Year' }, { icon: '☀️', label: 'Summer Sale' },
  { icon: '🌧️', label: 'Monsoon Sale' }, { icon: '🏷️', label: 'Clearance Sale' }, { icon: '🎉', label: 'Grand Opening' },
  { icon: '📅', label: 'Weekend Sale' }, { icon: '✨', label: 'Festive Sale' }
];
function renderFestivalCategories(containerId) {
  const el = document.getElementById(containerId); if (!el) return;
  el.innerHTML = FESTIVAL_CATEGORIES.map(c => `
    <div class="cat-tile" onclick="showAuth();setAuthMode('signup')"><div class="ic">${c.icon}</div><span>${escapeHtml(c.label)}</span></div>
  `).join('');
}

function renderPricingCards(containerId, opts) {
  const el = document.getElementById(containerId); if (!el) return;
  const mode = (opts && opts.mode) || 'landing';
  const freeLimit = (STATE.settings && STATE.settings.free_download_limit) ?? 1;
  const ctaFor = (plan) => mode === 'home'
    ? `onclick="goto('payment')"`
    : `onclick="showAuth();setAuthMode('signup')"`;
  const dlText = d => d.download_limit ? `${d.download_limit} downloads` : 'Unlimited downloads';
  const plans = [
    { name: 'Free', price: '₹0', suffix: '', features: [`${freeLimit} download/day`, 'Basic templates', 'Watermark on export'], cta: 'Get Started', featured: false },
  ].concat(PLAN_DURATIONS.map(d => ({ name: d.label, price: fmtMoney(d.price), suffix: '', features: [dlText(d), ...(d.video_limit ? [`${d.video_limit} videos`] : []), 'All premium templates', 'No watermark', 'HD export'], cta: 'Choose ' + d.label, featured: !!d.badge })));
  el.innerHTML = plans.map(p => `
    <div class="pricing-card ${p.featured ? 'featured' : ''}">
      <div class="pname">${p.name}</div>
      <div class="pprice">${p.price}<span>${p.suffix}</span></div>
      <ul>${p.features.map(f => `<li>${escapeHtml(f)}</li>`).join('')}</ul>
      <button class="btn ${p.featured ? 'btn-gold' : 'btn-outline'} btn-block" ${ctaFor(p.name)}>${p.cta}</button>
    </div>
  `).join('');
}

function renderSiteFooter(containerId) {
  const el = document.getElementById(containerId); if (!el) return;
  el.innerHTML = `
    <div class="foot-inner">
      <div style="max-width:340px;">
        <h4>Offer Poster Studio</h4>
        <p class="tagline">Professional promotional poster maker for businesses.</p>
      </div>
      <div class="foot-links">
        <a onclick="handleNavHome()">Home</a>
        <a onclick="handleNavTemplates()">Templates</a>
        <a onclick="handleNavPricing()">Pricing</a>
        <a onclick="handleNavFeatures()">Features</a>
        <a onclick="handleNavContact()">Contact</a>
        <a onclick="showPublicScreen('privacy')">Privacy Policy</a>
        <a onclick="showPublicScreen('terms')">Terms &amp; Conditions</a>
      </div>
    </div>
    <div class="foot-bottom">© ${new Date().getFullYear()} Offer Poster Studio · www.offerposterstudio.in</div>
  `;
}

function setAuthMode(mode) {
  STATE.authMode = mode;
  document.getElementById('tabLogin').classList.toggle('active', mode === 'login');
  document.getElementById('tabSignup').classList.toggle('active', mode === 'signup');
  document.getElementById('signupExtra').style.display = mode === 'signup' ? 'block' : 'none';
  document.getElementById('authTitle').textContent = mode === 'login' ? 'Welcome back' : 'Create your account';
  document.getElementById('authSub').textContent = mode === 'login' ? 'Sign in to keep making posters that sell.' : 'Start creating professional posters in minutes.';
  document.getElementById('authSubmitBtn').textContent = mode === 'login' ? 'Log In' : 'Create Account';
  document.getElementById('authSwitchText').innerHTML = mode === 'login'
    ? `New here? <a href="#" onclick="setAuthMode('signup');return false;">Create an account</a>`
    : `Already have an account? <a href="#" onclick="setAuthMode('login');return false;">Log in</a>`;
  document.getElementById('authError').style.display = 'none';
}
async function submitAuth() {
  const email = document.getElementById('authEmail').value.trim();
  const pw = document.getElementById('authPassword').value;
  const err = document.getElementById('authError'); err.style.display = 'none';
  if (!email || !pw) { err.textContent = 'Please fill in email and password.'; err.style.display = 'block'; return; }
  try {
    if (STATE.authMode === 'signup') {
      const shop = document.getElementById('signupShop').value.trim() || 'My Shop';
      await authSignUp(email, pw, shop);
      toast('Account created! Check your email if confirmation is required, then log in.');
      setAuthMode('login');
    } else {
      await authSignIn(email, pw);
      await boot();
    }
  } catch (e) {
    err.textContent = e.message || 'Something went wrong.'; err.style.display = 'block';
  }
}
function openForgot() { openSheet('sheetForgot'); }
async function submitForgot() {
  const email = document.getElementById('forgotEmail').value.trim();
  if (!email) { toast('Enter your email', true); return; }
  try {
    await authSendPasswordReset(email);
    document.getElementById('forgotMsg').style.display = 'block';
    document.getElementById('forgotMsg').textContent = 'Reset link sent — check your inbox.';
  } catch (e) { toast(e.message, true); }
}
async function logout() { await authSignOut(); window.location.reload(); }

function goto(screen) {
  STATE.currentScreen = screen;
  document.querySelectorAll('#mainShell .screen').forEach(s => s.classList.remove('active'));
  document.getElementById('screen-' + screen).classList.add('active');
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  const navMap = { home: 'home', marketplace: 'marketplace', dashboard: 'dashboard', profile: 'profile' };
  document.querySelectorAll(`.nav-item[data-nav="${navMap[screen] || screen}"]`).forEach(n => n.classList.add('active'));
  document.getElementById('bottomNav').style.display = (screen === 'editor' || screen === 'studio' || screen === 'toon') ? 'none' : 'flex';
  window.scrollTo(0, 0);
  if (screen === 'home') renderHome();
  if (screen === 'marketplace') renderMarketplace();
  if (screen === 'dashboard') renderDashboard();
  if (screen === 'profile') renderProfile();
  if (screen === 'payment') renderPayment();
  if (screen === 'library') renderLibraryGallery();
  // Design Studio is a separate module (studio.js); it boots itself lazily on first visit
  // so it never runs (and Fabric.js never initializes) for people who only use the poster editor.
  if (screen === 'studio' && window.Studio) Studio.enterScreen();
  // 2D Cartoon Ad Maker (toon-*.js, appended at the end of this file)
  if (screen === 'toon' && window.ToonUI) ToonUI.enter();
}
function exitStudio() { if (window.Studio) Studio.onExit(); goto('home'); }
function exitToon() { if (window.ToonUI) ToonUI.leave(); goto('home'); }
function openSheet(id) { document.getElementById('overlay').classList.add('show'); document.getElementById(id).classList.add('show'); }
function closeSheets() { document.getElementById('overlay').classList.remove('show'); document.querySelectorAll('.sheet').forEach(s => s.classList.remove('show')); }

function isPremiumLocked(t) { return !!t.premium && STATE.profile.plan === 'free'; }
function tplCard(t) {
  const catLabel = STATE.categories.find(c => c.id === t.category_id)?.label || t.category_id;
  const badge = t.festival || catLabel;
  const isFav = STATE.favorites.includes(t.id);
  const locked = isPremiumLocked(t);
  const openAction = locked ? `goto('payment')` : `openTemplate('${t.id}')`;
  return `<div class="tcard" onclick="${openAction}">
    <div class="thumb" style="background-image:url('${t.thumb_url || ''}')">
      <span class="badge">${escapeHtml(badge)}</span>
      <button class="fav" onclick="event.stopPropagation();toggleFavorite('${t.id}')">${isFav ? '❤️' : '🤍'}</button>
      <div class="tlabel">${escapeHtml(t.title)}</div>
      ${locked ? `<div class="lockbadge">🔒<span style="font-size:10px;font-weight:800;">PREMIUM</span></div>` : ''}
    </div>
    <div class="meta"><div class="cat">${escapeHtml(catLabel)}</div>
      <button class="use-btn" onclick="event.stopPropagation();${locked ? "goto('payment')" : `openTemplate('${t.id}')`}">${locked ? '🔓 Unlock' : 'Use Template'}</button>
    </div></div>`;
}

function setEditorTab(tab) {
  document.querySelectorAll('.etab').forEach(e => e.classList.toggle('active', e.dataset.tab === tab));
  document.querySelectorAll('.panel-block').forEach(p => p.classList.toggle('active', p.id === 'panel-' + tab));
  if (tab === 'style') { renderColorSwatches(); renderTextColorSwatches(); renderPillColorSwatches(); renderProductColorSwatches(); renderBorderlessToggle(); }
  if (tab === 'headertpl') { renderHeaderTplLibrary(); }
  if (tab === 'text') { renderTextControls(); renderTextLayerChips(); }
  if (tab === 'elements') { renderShapeLibrary(); renderElementControls(); }
}

// All solid, single-tone colors on purpose — no gradients or 2-color mixes here, since this
// swatch row sets a flat fill for text (headline/shop-name/footer), unlike the background
// THEME_COLORS/GRADIENT_PRESETS row above.
const TEXT_COLORS = [
  '#152420', '#FFFFFF', '#000000', '#5B6E67',
  '#CC9A3C', '#FFD700', '#F59E0B', '#FB923C',
  '#E1553B', '#DC2626', '#F43F5E', '#EC4899',
  '#7C3AED', '#6366F1', '#3B82F6', '#0EA5E9',
  '#0E6E5D', '#10B981', '#14B8A6', '#84CC16',
  '#2E5AAC', '#C4402A', '#8B2500', '#C0C0C0'
];

function renderTextColorSwatches() {
  const row = document.getElementById('textColorSwatches');
  if (!row) return;
  row.innerHTML = TEXT_COLORS.map(c => `
    <div class="swatch ${(STATE.editor.textColor === c) ? 'active' : ''}" style="background:${c}; border: 1.5px solid #cbd5e1;" onclick="setTextTheme('${c}')"></div>
  `).join('');
}

function setTextTheme(c) {
  pushHistory();
  STATE.editor.textColor = c;
  renderTextColorSwatches();
  renderPoster();
}

// "Full Screen (No Border)" — removes the header/footer bands and side border strips so
// the whole canvas is one flat, changeable color/gradient behind the photo and text.
function toggleBorderless() {
  pushHistory();
  STATE.editor.borderless = !STATE.editor.borderless;
  renderBorderlessToggle();
  renderPoster();
}
function renderBorderlessToggle() {
  const btn = document.getElementById('borderlessToggleBtn'); if (!btn || !STATE.editor) return;
  const on = !!STATE.editor.borderless;
  btn.textContent = on ? 'ON' : 'OFF';
  btn.className = 'btn btn-sm ' + (on ? 'btn-gold' : 'btn-outline');
}

// Discount / date pill and product-name caption each get their own independent color,
// separate from the main Text Color above (which only affects shop name / headline / address).
function renderPillColorSwatches() {
  const row = document.getElementById('pillColorSwatches');
  if (!row) return;
  row.innerHTML = TEXT_COLORS.map(c => `
    <div class="swatch ${(STATE.editor.pillTextColor === c) ? 'active' : ''}" style="background:${c}; border: 1.5px solid #cbd5e1;" onclick="setPillTextColor('${c}')"></div>
  `).join('');
}
function setPillTextColor(c) {
  pushHistory();
  STATE.editor.pillTextColor = c;
  renderPillColorSwatches();
  renderPoster();
}
function renderProductColorSwatches() {
  const row = document.getElementById('productColorSwatches');
  if (!row) return;
  row.innerHTML = TEXT_COLORS.map(c => `
    <div class="swatch ${(STATE.editor.productTextColor === c) ? 'active' : ''}" style="background:${c}; border: 1.5px solid #cbd5e1;" onclick="setProductTextColor('${c}')"></div>
  `).join('');
}
function setProductTextColor(c) {
  pushHistory();
  STATE.editor.productTextColor = c;
  renderProductColorSwatches();
  renderPoster();
}
 
function renderHome() {
  renderBoldSaleRow();
  renderSingleProductRow();
  const trending = document.getElementById('trendingRow');
  if (trending) trending.innerHTML = STATE.templates.filter(t => t.trending).slice(0, 10).map(tplCard).join('') || emptyRowMsg('No trending templates yet.');

  const featured = document.getElementById('featuredRow');
  if (featured) featured.innerHTML = STATE.templates.filter(t => t.featured).slice(0, 10).map(tplCard).join('') || emptyRowMsg('No featured templates yet.');

  const premium = document.getElementById('premiumRow');
  if (premium) premium.innerHTML = STATE.templates.filter(t => t.premium).slice(0, 10).map(tplCard).join('') || emptyRowMsg('No premium templates yet.');

  const catTiles = document.getElementById('catTiles');
  if (catTiles) {
    catTiles.innerHTML = STATE.categories.slice(0, 8).map(c => `
      <div class="cat-tile" onclick="goto('marketplace');setMarketCat('${c.id}')"><div class="ic">${c.icon}</div><span>${escapeHtml(c.label)}</span></div>`).join('');
  }

  const libRow = document.getElementById('homeLibraryRow');
  if (libRow) {
    libRow.innerHTML = (STATE.products || []).slice(0, 8).map(p => `
      <div class="tcard" onclick="goto('library')">
        <div class="thumb" style="background-image:url('${p.image_url}')">
          <span class="badge">Free</span>
          <div class="tlabel" style="font-size:12px;">${escapeHtml(p.name)}</div>
        </div>
        <div class="meta"><div class="use-btn" style="text-align:center;">View & Download</div></div>
      </div>
    `).join('') || '<p style="padding:0 18px;color:var(--muted);font-size:13px;">No photos available.</p>';
  }

  // Desktop-only marketing sections appended to the bottom of Home (invisible on mobile —
  // see .desktop-extra-sections in CSS — so the phone app view is unaffected).
  renderFeaturesGrid('homeFeaturesGrid');
  renderPricingCards('homePricingGrid', { mode: 'home' });
  renderSiteFooter('homeFooter');
}

function emptyRowMsg(m) { return `<p style="padding:0 18px;color:var(--muted);font-size:13px;">${m}</p>`; }
function runHomeSearch() {
  const q = document.getElementById('homeSearchInput').value.trim();
  goto('marketplace');
  setTimeout(() => { document.getElementById('searchInput').value = q; renderMarketplace(); }, 0);
}
function setMarketCat(id) { STATE.marketplaceCat = id; renderMarketplace(); }
function setMarketTag(id) { STATE.marketplaceTag = id; renderMarketplace(); }
function renderMarketplace() {
  const cats = [{ id: 'all', label: 'All' }, ...STATE.categories];
  document.getElementById('categoryPills').innerHTML = cats.map(c => `<div class="pill ${STATE.marketplaceCat === c.id ? 'active' : ''}" onclick="setMarketCat('${c.id}')">${escapeHtml(c.label)}</div>`).join('');
  const tags = [{ id: 'all', label: 'All Styles' }, { id: 'flyer', label: '📰 Flyer' }, { id: 'weekly', label: '🗓 Weekly' }, { id: 'festival', label: '🎉 Festival' }, { id: 'premium', label: '👑 Premium' }, { id: 'favorites', label: '❤️ Favorites' }];
  document.getElementById('tagPills').innerHTML = tags.map(t => `<div class="pill ${STATE.marketplaceTag === t.id ? 'active' : ''}" onclick="setMarketTag('${t.id}')">${t.label}</div>`).join('');
  let list = STATE.templates;
  const q = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  if (STATE.marketplaceCat !== 'all') list = list.filter(t => t.category_id === STATE.marketplaceCat);
  if (STATE.marketplaceTag === 'premium') list = list.filter(t => t.premium);
  else if (STATE.marketplaceTag === 'favorites') list = list.filter(t => STATE.favorites.includes(t.id));
  else if (STATE.marketplaceTag !== 'all') list = list.filter(t => (t.tags || []).includes(STATE.marketplaceTag) || (STATE.marketplaceTag === 'festival' && t.festival));
  if (q) list = list.filter(t => t.title.toLowerCase().includes(q) || (t.festival || '').toLowerCase().includes(q));
  document.getElementById('marketplaceGrid').innerHTML = list.length ? list.map(tplCard).join('') :
    `<div class="empty-state" style="grid-column:1/-1;"><div class="ic">🔍</div><h3>No templates found</h3><p>Try a different filter.</p></div>`;
}
async function toggleFavorite(templateId) {
  const isFav = STATE.favorites.includes(templateId);
  if (isFav) {
    await sb.from('favorites').delete().eq('user_id', STATE.user.id).eq('template_id', templateId);
    STATE.favorites = STATE.favorites.filter(id => id !== templateId);
    toast('Removed from favorites');
  } else {
    await sb.from('favorites').insert({ user_id: STATE.user.id, template_id: templateId });
    STATE.favorites.push(templateId);
    toast('Added to favorites');
  }
  if (STATE.currentScreen === 'home') renderHome();
  if (STATE.currentScreen === 'marketplace') renderMarketplace();
  if (STATE.currentScreen === 'dashboard') renderDashboard();
}

// A plan ends when plan_expires_at passes: drop to Free (server expire_plans does the same on the next load) and tell the user.
function expireLocalPlan() {
  const p = STATE.profile; if (!p || !p.plan_expires_at) return;
  const ms = new Date(p.plan_expires_at) - new Date();
  if (p.plan !== 'free' && ms <= 0) {
    p.plan = 'free';
    try { sb.from('profiles').update({ plan: 'free' }).eq('id', STATE.user.id).then(() => { }); } catch (e) { /* ignore */ }
    toast('Your plan has expired — you are on the Free plan now. Renew to continue.', true);
  } else if (p.plan !== 'free' && ms < 3 * 86400000) {
    toast('⏰ Your plan expires in ' + Math.max(1, Math.ceil(ms / 86400000)) + ' day(s) — renew to keep unlimited access.', true);
  }
}
function planNoticeHtml() { // banner text for the dashboard
  const p = STATE.profile; if (!p || !p.plan_expires_at) return '';
  const ms = new Date(p.plan_expires_at) - new Date(), d = Math.ceil(ms / 86400000);
  if (p.plan === 'free' && ms <= 0) return '❌ Your plan expired on ' + fmtDate(p.plan_expires_at) + '. You are on the Free plan (1 download + 1 save). Renew to continue.';
  if (p.plan !== 'free' && ms > 0 && d <= 7) return '⏰ Your plan expires in ' + d + ' day' + (d === 1 ? '' : 's') + ' (' + fmtDate(p.plan_expires_at) + '). Renew now so you do not lose access.';
  return '';
}
function planDaysRemaining() {
  if (!STATE.profile.plan_expires_at) return null;
  const diff = new Date(STATE.profile.plan_expires_at) - new Date();
  return Math.max(0, Math.ceil(diff / 86400000));
}
async function renderDashboard() {
  document.getElementById('dashAvatar').textContent = (STATE.profile.shop_name || 'U').charAt(0).toUpperCase();
  document.getElementById('dashName').textContent = STATE.profile.shop_name || 'My Shop';
  document.getElementById('dashEmail').textContent = STATE.profile.email;
  document.getElementById('planName').textContent = STATE.profile.plan === 'free' ? 'Free Plan' : (STATE.profile.plan === 'premium' ? 'Premium Plan ✨' : 'Business Plan 💼');
  const days = planDaysRemaining();
  document.getElementById('planDaysLeft').textContent = days !== null ? days + ' days left' : '';
  document.getElementById('planExpiryRow').textContent = STATE.profile.plan_expires_at ? (STATE.profile.plan === 'free' ? 'Expired ' : 'Expires ') + fmtDate(STATE.profile.plan_expires_at) : 'No active subscription';
  { let nb = document.getElementById('planNotice'); const msg = planNoticeHtml(); const row = document.getElementById('planExpiryRow').parentElement;
    if (!nb && row) { nb = document.createElement('div'); nb.id = 'planNotice'; nb.style.cssText = 'margin-top:10px;padding:10px 12px;border-radius:10px;background:#FEF3C7;color:#92400E;font-weight:700;font-size:13px;line-height:1.4'; row.parentElement.insertBefore(nb, row.nextSibling); }
    if (nb) { nb.textContent = msg; nb.style.display = msg ? 'block' : 'none'; } }
  quotaRemaining('image').then(n => { if (n !== null) document.getElementById('planExpiryRow').textContent += ' · ' + n + ' downloads left'; }).catch(() => { });
  document.getElementById('planUpgradeBtn').style.display = STATE.profile.plan === 'business' ? 'none' : 'inline-flex';

  const [postersRes, downloadsRes] = await Promise.all([
    sb.from('posters').select('*').eq('user_id', STATE.user.id).order('updated_at', { ascending: false }),
    sb.from('downloads_log').select('id').eq('user_id', STATE.user.id)
  ]);
  const posters = postersRes.data || [];
  document.getElementById('statPosters').textContent = posters.length;
  document.getElementById('statDownloads').textContent = (downloadsRes.data || []).length;
  document.getElementById('statFavs').textContent = STATE.favorites.length;

  let list = [];
  if (STATE.dashTab === 'all') {
    list = posters.map(p => ({ id: p.id, title: p.title, thumb: p.thumb_url, kind: 'poster' }));
  } else {
    list = STATE.templates.filter(t => STATE.favorites.includes(t.id)).map(t => ({ id: t.id, title: t.title, thumb: t.thumb_url, kind: 'template' }));
  }
  if (!list.length) {
    document.getElementById('dashGrid').innerHTML = '';
    document.getElementById('dashEmpty').innerHTML = `<div class="empty-state"><div class="ic">🖼️</div><h3>Nothing here yet</h3><p>Start a poster from a template or a blank canvas.</p><button class="btn btn-primary" onclick="goto('marketplace')">Browse Templates</button></div>`;
    return;
  }
  document.getElementById('dashEmpty').innerHTML = '';
  document.getElementById('dashGrid').innerHTML = list.map(item => `
    <div class="poster-item" onclick="${item.kind === 'poster' ? `resumePoster('${item.id}')` : `openTemplate('${item.id}')`}">
      <div class="pv" style="background-image:url('${item.thumb || ''}')"></div>
      <div class="pinfo">${escapeHtml(item.title || 'Untitled')}</div>
    </div>`).join('');
}
function setDashTab(tab) { STATE.dashTab = tab; document.querySelectorAll('.pill[data-tab]').forEach(p => p.classList.toggle('active', p.dataset.tab === tab)); renderDashboard(); }

let profileLogoUrl = null;
function renderProfile() {
  profileLogoUrl = STATE.profile.logo_url || null;
  document.getElementById('profileLogoPreview').innerHTML = profileLogoUrl ? `<img src="${profileLogoUrl}">` : '➕';
  document.getElementById('profShop').value = STATE.profile.shop_name || '';
  document.getElementById('profCategory').innerHTML = STATE.categories.map(c => `<option value="${c.id}" ${STATE.profile.category_id === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('');
  document.getElementById('profWhatsapp').value = STATE.profile.whatsapp || '';
  document.getElementById('profAddress').value = STATE.profile.address || '';
}
async function handleProfileLogoSelect(e) {
  const file = e.target.files[0]; if (!file) return;
  try {
    profileLogoUrl = await uploadFile('user-logos', file, STATE.user.id);
    document.getElementById('profileLogoPreview').innerHTML = `<img src="${profileLogoUrl}">`;
  } catch (err) { toast(err.message, true); }
}
async function saveProfile() {
  const payload = {
    shop_name: document.getElementById('profShop').value.trim() || STATE.profile.shop_name,
    category_id: document.getElementById('profCategory').value,
    whatsapp: document.getElementById('profWhatsapp').value.trim(),
    address: document.getElementById('profAddress').value.trim(),
    logo_url: profileLogoUrl
  };
  const { error } = await sb.from('profiles').update(payload).eq('id', STATE.user.id);
  if (error) { toast(error.message, true); return; }
  Object.assign(STATE.profile, payload);
  document.getElementById('avatarChip').textContent = (STATE.profile.shop_name || 'U').charAt(0).toUpperCase();
  toast('Profile updated');
  goto('dashboard');
}

// ===== Razorpay payment =====
// Payment happens through Razorpay (replacing the old UPI QR/manual-entry flow). As
// requested, the plan activates automatically the moment Razorpay confirms the payment
// succeeded — no separate admin approval step.
//
// ⚠️ Worth knowing: this activates directly from the browser as soon as Razorpay's success
// callback fires. That's simple and instant, but it is not the same as a server verifying
// Razorpay's payment signature — Razorpay's callback firing is a strong signal a real
// payment happened, but a determined person could still attempt to trigger this function
// without paying, since nothing server-side double-checks it. If that risk matters for your
// business, the hardened version of this (a Supabase Edge Function verifying the signature
// with your Razorpay Key Secret before writing to profiles/payments) can be added later —
// just ask.
const PLAN_DURATIONS = [
  { id: 'month1', label: '1 Month', months: 1, price: 299, note: 'One month of Premium access' },
  { id: 'month6', label: '6 Months', months: 6, price: 999, note: 'Six months of Premium access — best value', badge: true }
];
let selectedPlanDurationId = PLAN_DURATIONS[0].id;
function renderPayment() {
  selectedPlanDurationId = PLAN_DURATIONS[0].id;
  document.getElementById('paymentBody').innerHTML = `
    <div style="display:grid;gap:12px;margin-bottom:18px;">
      ${PLAN_DURATIONS.map(p => `
        <div class="pricing-card ${p.badge ? 'featured' : ''}" id="planCard-${p.id}" style="cursor:pointer;" onclick="selectPlanDuration('${p.id}')">
          <div class="pname">${p.label}</div>
          <div class="pprice">${fmtMoney(p.price)}</div>
          <p style="font-size:12.5px;color:var(--muted);margin:6px 0 0;">${p.note}</p>
          <p style="font-size:13px;font-weight:800;margin:6px 0 0;">${p.download_limit ? p.download_limit + ' downloads' : 'Unlimited downloads'}${p.video_limit ? ' · ' + p.video_limit + ' videos' : ''}</p>
        </div>
      `).join('')}
    </div>
    <button class="btn btn-gold btn-block" onclick="payWithRazorpay()">💳 Pay with Razorpay</button>
    <p style="font-size:11.5px;color:var(--muted);text-align:center;margin-top:12px;">Pay by card, UPI, netbanking or wallet. Your plan activates automatically the moment payment succeeds.</p>`;
  selectPlanDuration(selectedPlanDurationId);
}
function selectPlanDuration(id) {
  selectedPlanDurationId = id;
  PLAN_DURATIONS.forEach(p => {
    const el = document.getElementById('planCard-' + p.id);
    if (el) el.classList.toggle('selected', p.id === id);
  });
}
function payWithRazorpay() {
  const plan = PLAN_DURATIONS.find(p => p.id === selectedPlanDurationId);
  if (!plan) return;
  if (typeof Razorpay === 'undefined') { toast('Payment system could not load — check your connection and try again.', true); return; }
  const rzpKey = (STATE.settings && STATE.settings.razorpay_key_id) || RAZORPAY_KEY_ID;
  if (!rzpKey || /YOUR_KEY_ID/.test(rzpKey)) { toast('Payments are not set up yet — the site owner must add the Razorpay Key ID (Admin → Pricing & Limits).', true); return; }
  const rzp = new Razorpay({
    key: rzpKey,
    amount: plan.price * 100,
    currency: 'INR',
    name: 'Offer Poster Studio',
    description: `${plan.label} Plan`,
    prefill: { email: STATE.user?.email || '' },
    theme: { color: '#0E6E5D' },
    // Explicitly listing methods (rather than omitting this) makes Razorpay show all of
    // these as options up front instead of only what it guesses is relevant — this is
    // usually what fixes UPI not appearing. It still only works if UPI is enabled for your
    // account in the Razorpay Dashboard (Settings → Payment Methods) — see the note below.
    method: { netbanking: true, card: true, upi: true, wallet: true },
    notes: { user_id: STATE.user?.id || '', plan_id: plan.id },
    // With the server webhook enabled (Admin → Pricing & Limits), the plan is activated by the server after Razorpay confirms
    // the money; the browser only waits for it. Otherwise (webhook not set up) fall back to browser-side activation.
    handler: (response) => (STATE.settings && STATE.settings.razorpay_webhook_on) ? waitForServerActivation(plan, response.razorpay_payment_id) : activatePlanAfterPayment(plan, response.razorpay_payment_id),
    modal: { ondismiss: () => toast('Payment cancelled') }
  });
  rzp.on('payment.failed', (response) => toast('Payment failed: ' + (response.error?.description || 'please try again') + (/^rzp_test_/.test(rzpKey) ? ' (Test mode: use test card 4111 1111 1111 1111 or UPI success@razorpay)' : ''), true));
  rzp.open();
}
// Activates the plan immediately: extends from the current expiry if it's still active
// (so renewing before expiry adds on top rather than restarting the clock), otherwise
// starts fresh from now. The existing expire_plans check (already called in boot()) is
// what automatically deactivates the plan once plan_expires_at passes — no new backend
// piece needed for that part.
// ---- plan download quotas (Admin → Plans: "downloads included") ----
async function quotaRemaining(kind) { // number left, or null when unlimited / free plan / not tracked
  const p = STATE.profile; if (!p || p.plan === 'free') return null;
  const lim = kind === 'video' ? p.plan_video_limit : p.plan_download_limit;
  if (lim == null || !p.plan_started_at) return null;
  let q = sb.from('downloads_log').select('id', { count: 'exact', head: true }).eq('user_id', STATE.user.id).gte('created_at', p.plan_started_at);
  q = kind === 'video' ? q.eq('format', 'studio-video') : q.neq('format', 'studio-video');
  const { count } = await q; return Math.max(0, lim - (count || 0));
}
async function planQuotaExceeded(kind) { const r = await quotaRemaining(kind); return r !== null && r <= 0; }
async function waitForServerActivation(plan, paymentId) {
  toast('Payment received — activating your plan…');
  for (let i = 0; i < 20; i++) { // up to ~40 s for the webhook to arrive
    await new Promise(r => setTimeout(r, 2000));
    const { data } = await sb.from('profiles').select('*').eq('id', STATE.user.id).single();
    if (data && data.plan && data.plan !== 'free' && (!STATE.profile.plan_expires_at || data.plan_expires_at !== STATE.profile.plan_expires_at)) {
      Object.assign(STATE.profile, data); toast(`Payment successful! ${plan.label} plan activated.`); goto('dashboard'); return;
    }
  }
  toast('Payment received. Your plan will activate in a moment — refresh the page. If it does not, contact support with payment ID ' + paymentId, true);
}
async function activatePlanAfterPayment(plan, paymentId) {
  try {
    const now = new Date();
    const currentExpiry = STATE.profile.plan_expires_at ? new Date(STATE.profile.plan_expires_at) : null;
    const base = (currentExpiry && currentExpiry > now) ? currentExpiry : now;
    const newExpiry = new Date(base); newExpiry.setMonth(newExpiry.getMonth() + plan.months);

    // Download quotas: a limited plan adds its allowance on top of whatever is left of an active limited plan.
    const active = STATE.profile.plan !== 'free' && currentExpiry && currentExpiry > now;
    let dl = plan.download_limit ?? null, vl = plan.video_limit ?? null;
    if (active) {
      const rd = dl != null ? await quotaRemaining('image') : null, rv = vl != null ? await quotaRemaining('video') : null;
      if (rd != null) dl += rd; if (rv != null) vl += rv;
    }
    const quotaFields = { plan_download_limit: dl, plan_video_limit: vl, plan_started_at: now.toISOString(), plan_id: plan.id };
    let { error: profErr } = await sb.from('profiles').update(Object.assign({ plan: 'premium', plan_expires_at: newExpiry.toISOString() }, quotaFields)).eq('id', STATE.user.id);
    if (profErr) { // quota columns not created yet — still activate the paid plan
      const r2 = await sb.from('profiles').update({ plan: 'premium', plan_expires_at: newExpiry.toISOString() }).eq('id', STATE.user.id); profErr = r2.error;
    } else Object.assign(STATE.profile, quotaFields);
    if (profErr) throw profErr;

    await sb.from('payments').insert({ user_id: STATE.user.id, plan: 'premium', amount: plan.price, upi_transaction_id: paymentId, status: 'completed' });

    STATE.profile.plan = 'premium';
    STATE.profile.plan_expires_at = newExpiry.toISOString();
    toast(`Payment successful! ${plan.label} plan activated.`);
    goto('dashboard');
  } catch (err) {
    console.error(err);
    toast('Payment succeeded but activating your plan failed — contact support with payment ID ' + paymentId, true);
  }
}

const HEADER_FRAC = 0.35, FOOTER_FRAC = 0.085;
const THEME_COLORS = [
  '#061B4A', '#082A73', '#0D5FDB', '#35A7FF', '#0EA5E9', '#0F766E', '#0891B2',
  '#F5B82E', '#FFD447', '#F47B20', '#EA580C', '#CA8A04', '#FFE066',
  '#DC2626', '#B91C1C', '#E1553B', '#BE185D', '#DB2777', '#F43F5E', '#FB7185',
  '#7C2D12', '#6D28D9', '#9333EA', '#4338CA', '#8B5CF6', '#A78BFA',
  '#166534', '#15803D', '#0E6E5D', '#22C55E', '#65A30D',
  '#111827', '#1F2937', '#FFFFFF', '#FFF8E8', '#FFD1DC', '#B4F8C8', '#A0E7E5'
];
const GRADIENT_PRESETS = [
  // Bold / vivid — high contrast, punchy for sale banners
  { id: 'supermarket', colors: ['#061B4A', '#0D5FDB', '#35A7FF'] },
  { id: 'gold', colors: ['#F5B82E', '#FFD447', '#F47B20'] },
  { id: 'premium', colors: ['#061B4A', '#082A73', '#F5B82E'] },
  { id: 'sunset', colors: ['#F47B20', '#FFD447'] },
  { id: 'ocean', colors: ['#061B4A', '#0D5FDB'] },
  { id: 'royal', colors: ['#082A73', '#8C3AA8'] },
  { id: 'festival', colors: ['#B91C1C', '#F5B82E'] },
  { id: 'berry', colors: ['#BE185D', '#7C3AED'] },
  { id: 'forest', colors: ['#052e16', '#15803D', '#84CC16'] },
  { id: 'midnight', colors: ['#0B1024', '#1E1B4B', '#4338CA'] },
  { id: 'candy', colors: ['#DB2777', '#F59E0B'] },
  { id: 'emerald', colors: ['#022c22', '#0F766E', '#2DD4BF'] },
  { id: 'cashback', colors: ['#7C2D12', '#DC2626', '#F97316'] },
  { id: 'saleburst', colors: ['#F59E0B', '#EC4899', '#7C3AED'] },
  { id: 'blackfriday', colors: ['#000000', '#111827', '#DC2626'] },
  { id: 'neonpink', colors: ['#DB2777', '#8B5CF6', '#06B6D4'] },
  { id: 'ruby', colors: ['#450a0a', '#B91C1C', '#FCA5A5'] },
  { id: 'tropical', colors: ['#059669', '#FACC15', '#F97316'] },
  { id: 'galaxy', colors: ['#1E1B4B', '#7C3AED', '#EC4899'] },
  { id: 'lagoon', colors: ['#003049', '#0891B2', '#5EEAD4'] },
  { id: 'volcano', colors: ['#1c1204', '#EA580C', '#FDE047'] },
  { id: 'sapphire', colors: ['#020617', '#1D4ED8', '#38BDF8'] },
  // Light / soft pastel mixes — for a lighter, gentler "adipoli" look
  { id: 'peachlight', colors: ['#FFEDD5', '#FED7AA', '#FCA5A5'] },
  { id: 'mintlight', colors: ['#D1FAE5', '#A7F3D0', '#5EEAD4'] },
  { id: 'lilaclight', colors: ['#EDE9FE', '#DDD6FE', '#FBCFE8'] },
  { id: 'skylight', colors: ['#E0F2FE', '#BAE6FD', '#93C5FD'] },
  { id: 'blushlight', colors: ['#FFF1F2', '#FBCFE8', '#F9A8D4'] },
  { id: 'lemonlight', colors: ['#FEFCE8', '#FEF08A', '#FDE047'] },
  { id: 'limelight', colors: ['#F7FEE7', '#D9F99D', '#BEF264'] },
  { id: 'creamgold', colors: ['#FFFBEB', '#FDE68A', '#FBBF24'] },
  { id: 'roseGold', colors: ['#FFF1E6', '#FBCFE8', '#F0ABFC'] }
];
const BUILTIN_STICKERS = [
  { cat: 'festival', items: ['🎉', '🪔', '🎊', '🌟', '🎆', '🕌', '🎄', '🧨', '🥳', '🎇'] },
  { cat: 'badges', items: ['🏷️', '🔥', '⭐', '💯', '✅', '🆕', '⚡', '🎯'] },
  { cat: 'general', items: ['❤️', '👍', '🛍️', '🎁', '📢', '💰', '🛒', '⏰'] },
];
// Real drawn badge graphics (not emoji) for the bold "sale poster" look — starburst % OFF
// tags, ribbon-style SALE badges, etc. Draggable/resizable/rotatable like any other sticker.
const BADGE_PRESETS = [
  { id: 'off50', shape: 'burst', lines: ['50%', 'OFF'], bg: '#8C3AA8', fg: '#ffffff' },
  { id: 'off70', shape: 'burst', lines: ['75%', 'OFF'], bg: '#DC2626', fg: '#ffffff' },
  { id: 'off30', shape: 'circle', lines: ['30%', 'OFF'], bg: '#059669', fg: '#ffffff' },
  { id: 'sale', shape: 'circle', lines: ['SALE'], bg: '#F59E0B', fg: '#1c1204' },
  { id: 'hotdeal', shape: 'burst', lines: ['HOT', 'DEAL'], bg: '#EA580C', fg: '#ffffff' },
  { id: 'dontmiss', shape: 'ribbon', lines: ["DON'T", 'MISS IT'], bg: '#B91C1C', fg: '#ffffff' },
  { id: 'newarrival', shape: 'circle', lines: ['NEW'], bg: '#0EA5E9', fg: '#ffffff' },
  { id: 'limited', shape: 'ribbon', lines: ['LIMITED', 'OFFER'], bg: '#111827', fg: '#ffffff' }
];
// Full ready-made banner presets matching the bold "sale poster" reference style — theme,
// headline, font and badge stickers already set up; the person just adds their own photo,
// shop name and contact details on top.
const BOLD_POSTER_PRESETS = [
  {
    id: 'cashback', title: 'Cashback Offer', thumb: 'linear-gradient(135deg,#7C2D12,#DC2626,#F97316)',
    themeGradientId: 'cashback', font: 'titan',
    headline: '100% OFF CASHBACK OFFER', dateRange: 'ONLY FOR TWO DAYS', discount: '',
    badges: []
  },
  {
    id: 'saleburst', title: 'Sale Burst', thumb: 'linear-gradient(135deg,#F59E0B,#EC4899,#7C3AED)',
    themeGradientId: 'saleburst', font: 'chango',
    headline: 'SALE ONLY TODAY', dateRange: 'THIS WEEK ONLY', discount: '',
    badges: [{ presetId: 'sale', x: 0.33, y: 0.6, scale: 1.9 }, { presetId: 'off50', x: 0.78, y: 0.68, scale: 1.2 }]
  },
  {
    id: 'blackfriday', title: 'Black Friday Sale', thumb: 'linear-gradient(135deg,#000000,#111827,#DC2626)',
    themeGradientId: 'blackfriday', font: 'anton',
    headline: 'BLACK FRIDAY SALE', dateRange: '25 NOV', discount: 'UP TO 75% OFF',
    badges: [{ presetId: 'dontmiss', x: 0.86, y: 0.14, scale: 1.05 }]
  }
];
// Ready-made single-product-photo poster templates: one big product photo slot with a
// placeholder image + sample price/name — replace the photo and edit every text exactly
// like any other poster, the bold theme/headline/badge are just the starting point.
const SINGLE_PRODUCT_PRESETS = [
  {
    id: 'freshdeal', title: 'Fresh Deal', thumb: 'linear-gradient(135deg,#022c22,#0F766E,#2DD4BF)',
    themeGradientId: 'emerald', font: 'righteous',
    headline: 'FRESH DEAL TODAY', dateRange: 'LIMITED STOCK', discount: '',
    demoImg: 0, mrp: '199', offerPrice: '149',
    badges: [{ presetId: 'off30', x: 0.82, y: 0.18, scale: 1.1 }]
  },
  {
    id: 'megasale', title: 'Mega Sale', thumb: 'linear-gradient(135deg,#7C2D12,#EA580C,#F59E0B)',
    themeGradientId: 'sunset', font: 'bungee',
    headline: 'MEGA SALE OFFER', dateRange: 'THIS WEEKEND', discount: '',
    demoImg: 1, mrp: '999', offerPrice: '599',
    badges: [{ presetId: 'off50', x: 0.82, y: 0.18, scale: 1.15 }]
  },
  {
    id: 'newarrival', title: 'New Arrival', thumb: 'linear-gradient(135deg,#061B4A,#0D5FDB,#35A7FF)',
    themeGradientId: 'ocean', font: 'russo',
    headline: 'NEW ARRIVAL', dateRange: 'JUST LAUNCHED', discount: '',
    demoImg: 2, mrp: '', offerPrice: '499',
    badges: [{ presetId: 'newarrival', x: 0.82, y: 0.18, scale: 1.1 }]
  },
  {
    id: 'bestprice', title: 'Best Price', thumb: 'linear-gradient(135deg,#082A73,#8C3AA8)',
    themeGradientId: 'royal', font: 'paytone',
    headline: 'BEST PRICE GUARANTEE', dateRange: '', discount: '',
    demoImg: 3, mrp: '799', offerPrice: '549',
    badges: []
  },
  {
    id: 'flashsale', title: 'Flash Sale', thumb: 'linear-gradient(135deg,#111827,#DC2626)',
    themeGradientId: 'blackfriday', font: 'titan',
    headline: 'FLASH SALE', dateRange: 'TODAY ONLY', discount: '',
    demoImg: 4, mrp: '1299', offerPrice: '699',
    badges: [{ presetId: 'off70', x: 0.82, y: 0.18, scale: 1.15 }]
  },
  {
    id: 'premiumpick', title: 'Premium Pick', thumb: 'linear-gradient(135deg,#1c1204,#B8842E,#F5B82E)',
    themeGradientId: 'gold', font: 'lilita',
    headline: 'PREMIUM PICK', dateRange: '', discount: '',
    demoImg: 5, mrp: '', offerPrice: '',
    badges: [{ presetId: 'sale', x: 0.82, y: 0.18, scale: 1 }]
  }
];
const ML_PHRASES = ['🌙Ramadan Offer','🌸Onam Festival','🎄Christmas Carnival','🕌Eid Offers','🪔Diwali Sale','👗Fashion Sale','📱Mobile Fest','🛒Grocery Offer','💍Jewellery Offer','🧴Beauty Sale','🏠Home Essentials','🛍️ഇന്ന്.മാത്രം ഓഫർ', '🛍️മെഗാ സെയിൽ', '🛍️വമ്പൻ വിലക്കുറവ്', '📦സ്റ്റോക്ക് ക്ലിയറൻസ്', '🌸ഓണം.സ്പെഷ്യൽ ഓഫർ', '🧨വിഷു ഓഫർ', '🌜പെരുന്നാൾ ഓഫർ', '🚚പരിമിതകാല ഓഫർ'];
const EN_PHRASES = ['🔥MEGA OFFER', '🛍️BIG SALE', '🎉GRAND SALE', '💥UP TO 50% OFF', '🏷️FLAT DISCOUNT', '⏰LIMITED TIME OFFER', '📅TODAY ONLY', '⭐BEST PRICE', '🎊FESTIVE OFFER', '💰SUPER SAVINGS', '📦CLEARANCE SALE', '✨SPECIAL OFFER', '🛒BUY NOW'];
const FONT_OPTIONS = [
  { id: 'display', label: 'Fraunces', css: "'Fraunces', serif" },
  { id: 'body', label: 'Manrope', css: "'Manrope', sans-serif" },
  { id: 'ml', label: 'Malayalam', css: "'Noto Sans Malayalam','Manrope', sans-serif" },
  { id: 'ml-baloo', label: 'മലയാളം അടിപൊളി', css: "'Baloo Chettan 2','Noto Sans Malayalam',sans-serif" },
  { id: 'ml-manjari', label: 'മലയാളം ബോൾഡ്', css: "'Manjari','Noto Sans Malayalam',sans-serif" },
  { id: 'ml-chilanka', label: 'മലയാളം സ്റ്റൈൽ', css: "'Chilanka','Noto Sans Malayalam',cursive" },
  { id: 'ml-gayathri', label: 'മലയാളം ഗായത്രി', css: "'Gayathri','Noto Sans Malayalam',sans-serif" },
  { id: 'ml-serif', label: 'മലയാളം ക്ലാസിക്', css: "'Noto Serif Malayalam','Noto Sans Malayalam',serif" },
  { id: 'ml-suranna', label: 'മലയാളം എലഗന്റ്', css: "'Suranna','Noto Serif Malayalam',serif" },
  { id: 'ml-uroob', label: 'മലയാളം കാലിഗ്രഫി', css: "'Uroob','Noto Sans Malayalam',cursive" },
  { id: 'hi', label: 'Hindi', css: "'Noto Sans Devanagari','Manrope',sans-serif" },
  { id: 'hi-baloo', label: 'हिंदी बोल्ड', css: "'Baloo 2','Noto Sans Devanagari',sans-serif" },
  { id: 'hi-yatra', label: 'हिंदी स्टाइल', css: "'Yatra One','Noto Sans Devanagari',cursive" },
  { id: 'hi-kalam', label: 'हिंदी लिखावट', css: "'Kalam','Noto Sans Devanagari',cursive" },
  { id: 'bn', label: 'Bengali', css: "'Noto Sans Bengali','Manrope',sans-serif" },
  { id: 'bn-baloo', label: 'বাংলা বোল্ড', css: "'Baloo Da 2','Noto Sans Bengali',sans-serif" },
  { id: 'bn-galada', label: 'বাংলা স্টাইল', css: "'Galada','Noto Sans Bengali',cursive" },
  { id: 'pa', label: 'Punjabi', css: "'Noto Sans Gurmukhi','Manrope',sans-serif" },
  { id: 'pa-baloo', label: 'ਪੰਜਾਬੀ ਬੋਲਡ', css: "'Baloo Paaji 2','Noto Sans Gurmukhi',sans-serif" },
  { id: 'pa-mukta', label: 'ਪੰਜਾਬੀ ਸਟਾਈਲ', css: "'Mukta Mahee','Noto Sans Gurmukhi',sans-serif" },
  { id: 'gu', label: 'Gujarati', css: "'Noto Sans Gujarati','Manrope',sans-serif" },
  { id: 'gu-baloo', label: 'ગુજરાતી બોલ્ડ', css: "'Baloo Bhai 2','Noto Sans Gujarati',sans-serif" },
  { id: 'gu-rasa', label: 'ગુજરાતી એલિગન્ટ', css: "'Rasa','Noto Sans Gujarati',serif" },
  { id: 'or', label: 'Odia', css: "'Noto Sans Oriya','Manrope',sans-serif" },
  { id: 'or-baloo', label: 'ଓଡ଼ିଆ ବୋଲ୍ଡ', css: "'Baloo Bhaina 2','Noto Sans Oriya',sans-serif" },
  { id: 'or-utsaah', label: 'ଓଡ଼ିଆ ଷ୍ଟାଇଲ୍', css: "'Utsaah','Noto Sans Oriya',sans-serif" },
  { id: 'ta', label: 'Tamil', css: "'Noto Sans Tamil','Manrope',sans-serif" },
  { id: 'ta-baloo', label: 'தமிழ் போல்ட்', css: "'Baloo Thambi 2','Noto Sans Tamil',sans-serif" },
  { id: 'ta-kavi', label: 'தமிழ் கையெழுத்து', css: "'Kavivanar','Noto Sans Tamil',cursive" },
  { id: 'te', label: 'Telugu', css: "'Noto Sans Telugu','Manrope',sans-serif" },
  { id: 'te-baloo', label: 'తెలుగు బోల్డ్', css: "'Baloo Tammudu 2','Noto Sans Telugu',sans-serif" },
  { id: 'te-mallanna', label: 'తెలుగు స్టైల్', css: "'Mallanna','Noto Sans Telugu',sans-serif" },
  { id: 'kn', label: 'Kannada', css: "'Noto Sans Kannada','Manrope',sans-serif" },
  { id: 'kn-baloo', label: 'ಕನ್ನಡ ಬೋಲ್ಡ್', css: "'Baloo Tamma 2','Noto Sans Kannada',sans-serif" },
  { id: 'kn-hubballi', label: 'ಕನ್ನಡ ಶೈಲಿ', css: "'Hubballi','Noto Sans Kannada',cursive" },
  { id: 'ur', label: 'Urdu', css: "'Noto Nastaliq Urdu','Manrope',sans-serif" },
  { id: 'ur-gulzar', label: 'اردو اسٹائل', css: "'Gulzar','Noto Nastaliq Urdu',cursive" },
  { id: 'bungee-shade', label: 'Bungee 3D', css: 'Bungee Shade, cursive' },
  { id: 'bungee', label: 'Bungee', css: 'Bungee, cursive' },
  { id: 'bowlby', label: 'Bowlby', css: 'Bowlby One SC, sans-serif' },
  { id: 'titan', label: 'Titan', css: 'Titan One, sans-serif' },
  { id: 'anton', label: 'Anton', css: 'Anton, sans-serif' },
  { id: 'bebas', label: 'Bebas', css: 'Bebas Neue, sans-serif' },
  { id: 'russo', label: 'Russo', css: 'Russo One, sans-serif' },
  { id: 'righteous', label: 'Righteous', css: 'Righteous, sans-serif' },
  { id: 'luckiest', label: 'Luckiest', css: 'Luckiest Guy, cursive' },
  { id: 'lilita', label: 'Lilita', css: 'Lilita One, cursive' },
  { id: 'chango', label: 'Chango', css: 'Chango, cursive' },
  { id: 'coiny', label: 'Coiny', css: 'Coiny, cursive' },
  { id: 'paytone', label: 'Paytone', css: 'Paytone One, sans-serif' }
];
// Every Indian script the app supports fonts for, in the order checked. Each group knows
// which of its own fonts are "native" to it (so picking one of those in the Style tab makes
// text in that script render in that exact look) and a safe default (Noto Sans for the script) to
// fall back to if the person picked a Latin font while typing in that script — so text never
// renders as boxes/tofu.
const SCRIPT_GROUPS = [
  { key: 'ml', regex: /[\u0D00-\u0D7F]/, fontIds: ['ml', 'ml-baloo', 'ml-manjari', 'ml-chilanka', 'ml-gayathri', 'ml-serif', 'ml-suranna', 'ml-uroob'], defaultId: 'ml' },
  { key: 'hi', regex: /[\u0900-\u097F]/, fontIds: ['hi', 'hi-baloo', 'hi-yatra', 'hi-kalam'], defaultId: 'hi' },
  { key: 'bn', regex: /[\u0980-\u09FF]/, fontIds: ['bn', 'bn-baloo', 'bn-galada'], defaultId: 'bn' },
  { key: 'pa', regex: /[\u0A00-\u0A7F]/, fontIds: ['pa', 'pa-baloo', 'pa-mukta'], defaultId: 'pa' },
  { key: 'gu', regex: /[\u0A80-\u0AFF]/, fontIds: ['gu', 'gu-baloo', 'gu-rasa'], defaultId: 'gu' },
  { key: 'or', regex: /[\u0B00-\u0B7F]/, fontIds: ['or', 'or-baloo', 'or-utsaah'], defaultId: 'or' },
  { key: 'ta', regex: /[\u0B80-\u0BFF]/, fontIds: ['ta', 'ta-baloo', 'ta-kavi'], defaultId: 'ta' },
  { key: 'te', regex: /[\u0C00-\u0C7F]/, fontIds: ['te', 'te-baloo', 'te-mallanna'], defaultId: 'te' },
  { key: 'kn', regex: /[\u0C80-\u0CFF]/, fontIds: ['kn', 'kn-baloo', 'kn-hubballi'], defaultId: 'kn' },
  { key: 'ur', regex: /[\u0600-\u06FF]/, fontIds: ['ur', 'ur-gulzar'], defaultId: 'ur' }
];
const MALAYALAM_FONT_IDS = SCRIPT_GROUPS[0].fontIds;
// Picks the right font for a piece of text: detects which Indian script (if any) it's
// written in, and if the person has chosen one of that script's own fonts in the Style tab,
// uses that font's exact look (e.g. the bold "അടിപൊളി" Baloo style); otherwise falls back to
// that script's safe default font so text never renders as boxes/tofu — and Latin text keeps
// using whatever font was picked, same as before.
function resolveTextFontCss(ed, content, fontFamily) {
  for (const group of SCRIPT_GROUPS) {
    if (group.regex.test(content)) {
      const chosen = group.fontIds.includes(ed.font) ? ed.font : group.defaultId;
      const f = FONT_OPTIONS.find(f => f.id === chosen);
      return f ? f.css : fontFamily;
    }
  }
  return fontFamily;
}

function getSlotRects(count, layoutType = 'grid') {
  const gap = 0.012, rects = [];
  const n = parseInt(count);
 
  // 1️⃣ Weekend Loot സ്റ്റൈൽ ലേഔട്ട്
  if (layoutType === 'layout_loot') {
    rects.push({ x: 0.02, y: 0.02, w: 0.45, h: 0.30 }); 
    rects.push({ x: 0.50, y: 0.02, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.74, y: 0.02, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.50, y: 0.18, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.74, y: 0.18, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.02, y: 0.34, w: 0.45, h: 0.30 }); 
    rects.push({ x: 0.50, y: 0.34, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.74, y: 0.34, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.50, y: 0.50, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.74, y: 0.50, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.02, y: 0.66, w: 0.45, h: 0.30 }); 
    rects.push({ x: 0.50, y: 0.66, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.74, y: 0.66, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.50, y: 0.82, w: 0.22, h: 0.14 }); 
    rects.push({ x: 0.74, y: 0.82, w: 0.22, h: 0.14 }); 
    return rects;
  }

  // 2️⃣ Eid Night Fiesta സ്റ്റൈൽ ലേഔട്ട്
  if (layoutType === 'layout_fiesta') {
    rects.push({ x: 0.02, y: 0.02, w: 0.22, h: 0.20 });
    rects.push({ x: 0.26, y: 0.02, w: 0.22, h: 0.20 });
    rects.push({ x: 0.50, y: 0.02, w: 0.22, h: 0.20 });
    rects.push({ x: 0.74, y: 0.02, w: 0.22, h: 0.20 });
    rects.push({ x: 0.02, y: 0.24, w: 0.46, h: 0.38 }); 
    rects.push({ x: 0.50, y: 0.24, w: 0.46, h: 0.20 }); 
    rects.push({ x: 0.50, y: 0.46, w: 0.22, h: 0.16 });
    rects.push({ x: 0.74, y: 0.46, w: 0.22, h: 0.16 });
    rects.push({ x: 0.02, y: 0.64, w: 0.22, h: 0.18 });
    rects.push({ x: 0.26, y: 0.64, w: 0.22, h: 0.18 });
    rects.push({ x: 0.50, y: 0.64, w: 0.46, h: 0.18 });
    rects.push({ x: 0.02, y: 0.84, w: 0.22, h: 0.14 });
    rects.push({ x: 0.26, y: 0.84, w: 0.22, h: 0.14 });
    rects.push({ x: 0.50, y: 0.84, w: 0.22, h: 0.14 });
    rects.push({ x: 0.74, y: 0.84, w: 0.22, h: 0.14 });
    return rects;
  }

  // 3️⃣ Buy More Save More ലേഔട്ട്
  if (layoutType === 'layout_buymore') {
    rects.push({ x: 0.02, y: 0.02, w: 0.31, h: 0.30 });
    rects.push({ x: 0.35, y: 0.02, w: 0.31, h: 0.30 });
    rects.push({ x: 0.68, y: 0.02, w: 0.30, h: 0.30 });
    rects.push({ x: 0.02, y: 0.34, w: 0.48, h: 0.32 }); 
    rects.push({ x: 0.52, y: 0.34, w: 0.46, h: 0.32 }); 
    rects.push({ x: 0.02, y: 0.68, w: 0.31, h: 0.30 });
    rects.push({ x: 0.35, y: 0.68, w: 0.31, h: 0.30 });
    rects.push({ x: 0.68, y: 0.68, w: 0.30, h: 0.30 });
    return rects;
  }

  // 4️⃣ Onam Special ലേഔട്ട്
  if (layoutType === 'layout_onam') {
    rects.push({ x: 0.02, y: 0.02, w: 0.31, h: 0.31 });
    rects.push({ x: 0.35, y: 0.02, w: 0.31, h: 0.31 });
    rects.push({ x: 0.68, y: 0.02, w: 0.30, h: 0.31 });
    rects.push({ x: 0.02, y: 0.35, w: 0.48, h: 0.31 });
    rects.push({ x: 0.52, y: 0.35, w: 0.46, h: 0.31 });
    rects.push({ x: 0.02, y: 0.68, w: 0.31, h: 0.30 });
    rects.push({ x: 0.35, y: 0.68, w: 0.31, h: 0.30 });
    rects.push({ x: 0.68, y: 0.68, w: 0.30, h: 0.30 });
    return rects;
  }

  // സാധാരണ ഗ്രീഡ് ലേഔട്ടുകൾ
  if (n === 4 && layoutType === 'combo') {
    rects.push({ x: 0, y: 0, w: 1, h: 0.52 });
    rects.push({ x: 0, y: 0.54, w: 0.32, h: 0.44 });
    rects.push({ x: 0.34, y: 0.54, w: 0.32, h: 0.44 });
    rects.push({ x: 0.68, y: 0.54, w: 0.32, h: 0.44 });
    return rects;
  }
  
  

  if (n === 4 && layoutType === 'combo') {
    rects.push({ x: 0, y: 0, w: 1, h: 0.52 });
    rects.push({ x: 0, y: 0.54, w: 0.32, h: 0.44 });
    rects.push({ x: 0.34, y: 0.54, w: 0.32, h: 0.44 });
    rects.push({ x: 0.68, y: 0.54, w: 0.32, h: 0.44 });
    return rects;
  }
  function grid(cols, rows) {
    const cw = (1 - gap * (cols + 1)) / cols, rh = (1 - gap * (rows + 1)) / rows;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) rects.push({ x: gap + c * (cw + gap), y: gap + r * (rh + gap), w: cw, h: rh });
  }
  if (n === 1) rects.push({ x: 0, y: 0, w: 1, h: 1 });
  else if (n === 2) grid(2, 1); else if (n === 4) grid(2, 2); else if (n === 6) grid(3, 2);
  else if (n === 9) grid(3, 3); else if (n === 12) grid(4, 3); else if (n === 20) grid(4, 5); else grid(2, 2);
  return rects;
}

const DEMO_STOCK_IMAGES = [
  'https://images.unsplash.com/photo-1542838132-92c53300491e?w=400&q=60',
  'https://images.unsplash.com/photo-1550989460-0adf9ea622e2?w=400&q=60',
  'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=400&q=60',
  'https://images.unsplash.com/photo-1483985988355-763728e1935b?w=400&q=60',
  'https://images.unsplash.com/photo-1567306301408-9b74779a11af?w=400&q=60',
  'https://images.unsplash.com/photo-1512909006721-3d6018887383?w=400&q=60',
  'https://images.unsplash.com/photo-1560472354-b33ff0c44a43?w=400&q=60',
  'https://images.unsplash.com/photo-1573883431205-98b5f10aaedb?w=400&q=60',
  'https://images.unsplash.com/photo-1519744792095-2f2205e87b6f?w=400&q=60',
  'https://images.unsplash.com/photo-1607083206968-13611e3d76db?w=400&q=60',
  'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=400&q=60',
  'https://images.unsplash.com/photo-1441984904996-e0b6ba687e04?w=400&q=60',
];
function demoSlotPhoto(i) {
  if (STATE.products && STATE.products.length) {
    const p = STATE.products[i % STATE.products.length];
    return { img: p.image_url, mrp: p.mrp ? String(p.mrp) : '', offerPrice: p.offer_price ? String(p.offer_price) : '', offerText: p.name };
  }
  return { img: DEMO_STOCK_IMAGES[i % DEMO_STOCK_IMAGES.length], mrp: '', offerPrice: '', offerText: '' };
}

function renderHeaderTplLibrary() {
  const BUILTIN_HEADER_BANNERS = [
    { image_url: 'https://images.unsplash.com/photo-1607083206968-13611e3d76db?w=600&q=80' },
    { image_url: 'https://images.unsplash.com/photo-1555421689-491a97ff2040?w=600&q=80' },
    { image_url: 'https://images.unsplash.com/photo-1534452203293-494d7ddbf7e0?w=600&q=80' },
    { image_url: 'https://images.unsplash.com/photo-1513151233558-d860539817?w=600&q=80' }
  ];
  const banners = (STATE.banners && STATE.banners.length > 0) ? STATE.banners : BUILTIN_HEADER_BANNERS;
  const grid = document.getElementById('headerTplLibraryGrid');
  if (grid) {
    grid.innerHTML = banners.length ? banners.map(b => `
      <div class="sticker-item" onclick="applyHeaderBanner('${b.image_url}')" style="aspect-ratio:16/9; cursor:pointer; overflow:hidden; border-radius:10px; background:#eee; border: 1.5px solid var(--line);">
        <img src="${b.image_url}" style="width:100%; height:100%; object-fit:cover; display:block;" crossorigin="anonymous">
      </div>
    `).join('') : '<p style="font-size:12px;color:var(--muted);text-align:center;padding:20px;">No header templates available.</p>';
  }
}
function applyHeaderBanner(url) {
  pushHistory();
  STATE.editor.heroBanner = url;
  renderPoster();
  toast('Top banner applied!');
}
function removeHeaderBanner() {
  pushHistory();
  STATE.editor.heroBanner = null;
  renderPoster();
  toast('Top banner removed');
}

function defaultTextLayers() {
  return [
    { id: 'headerShop', key: 'headerShop', x: 0.5, y: 0.045, scale: 1, rotation: 0, curve: 0, visible: true },
    { id: 'headline', key: 'headline', x: 0.5, y: 0.175, scale: 1, rotation: 0, curve: 0, visible: true },
    { id: 'pill', key: 'pill', x: 0.5, y: 0.30, scale: 1, rotation: 0, curve: 0, visible: true },
    { id: 'footerShop', key: 'footerShop', x: 0.16, y: 0.945, scale: 1, rotation: 0, curve: 0, visible: true },
    { id: 'footerAddress', key: 'footerAddress', x: 0.16, y: 0.978, scale: 1, rotation: 0, curve: 0, visible: true },
    { id: 'footerWhatsapp', key: 'footerWhatsapp', x: 0.84, y: 0.955, scale: 1, rotation: 0, curve: 0, visible: true }
  ];
}
function ensureTexts(ed) { if (ed && !ed.texts) { ed.texts = defaultTextLayers(); } return ed ? ed.texts : null; }
function textLayerContent(ed, key) {
  switch (key) {
    case 'headerShop': return (ed.shopName || '').toUpperCase();
    case 'headline': return ed.headline || '';
    case 'pill': return ed.dateRange || ed.discount || '';
    case 'footerShop': return ed.shopName || '';
    case 'footerAddress': return ed.address || '';
    case 'footerWhatsapp': return ed.whatsapp ? ('📞 ' + ed.whatsapp) : '';
    default: return '';
  }
}
function textLayerFieldKey(key) {
  return { headerShop: 'shopName', headline: 'headline', pill: 'dateRange', footerShop: 'shopName', footerAddress: 'address', footerWhatsapp: 'whatsapp' }[key];
}
function textLayerLabel(key) {
  return { headerShop: 'Shop Name (Header)', headline: 'Offer Headline', pill: 'Date / Discount Pill', footerShop: 'Shop Name (Footer)', footerAddress: 'Address', footerWhatsapp: 'WhatsApp Number' }[key] || 'Text';
}
function textLayerBaseSizeFrac(key) {
  return { headerShop: 0.030, headline: 0.078, pill: 0.030, footerShop: 0.036, footerAddress: 0.026, footerWhatsapp: 0.030 }[key] || 0.03;
}

function blankEditorState(template) {
  return {
    templateId: template ? template.id : null,
    title: template ? template.title : 'Blank Poster',
    theme: template ? template.theme_color : THEME_COLORS[0],
    layout: template ? template.layout : '4',
    layoutType: 'grid',
    themeType: 'solid', themeGradient: GRADIENT_PRESETS[0].colors,
    font: 'display',
    shopName: STATE.profile.shop_name || 'നിങ്ങളുടെ കടയുടെ പേര്',
    headline: template && template.festival ? (template.festival + ' 🛍️ഓഫർ') : '🛍️ഇന്ന്.മാത്രം ഓഫർ',
    dateRange: '', price: '₹499', discount: 'വൻ വിലക്കുറവ്',
    whatsapp: STATE.profile.whatsapp || '+91 0000000000',
    address: STATE.profile.address || 'ബസ് സ്റ്റാൻഡിന് സമീപം / Near Bus Stand',
    logo: STATE.profile.logo_url || null,
    logoScale: 1, logoWidthScale: 1, logoHeightScale: 1, logoX: 0.05, logoY: 0.04,
    heroBanner: template ? (template.hero_banner_url || null) : null,
    stickers: [],
    texts: defaultTextLayers(),
    slots: getSlotRects(template ? template.layout : '4', 'grid').map((r, i) => ({
      ...r, offX: 0.5, offY: 0.5, zoom: 1,
      ...(template ? demoSlotPhoto(i) : { img: null, mrp: '', offerPrice: '', offerText: '' })
    })),
    id: uid(), dbId: null
  };
}
function openTemplate(id) {
  const t = STATE.templates.find(t => t.id === id); if (!t) return;
  if (isPremiumLocked(t)) { goto('payment'); return; }
  STATE.editor = blankEditorState(t);
  enterEditor();
}
function startBlankPoster() { STATE.editor = blankEditorState(null); enterEditor(); }
function enterEditor() {
  ensureTexts(STATE.editor);
  goto('editor');
  document.getElementById('editorTitle').textContent = STATE.editor.title;
  document.getElementById('fShopName').value = STATE.editor.shopName;
  document.getElementById('fHeadline').value = STATE.editor.headline;
  document.getElementById('fDateRange').value = STATE.editor.dateRange;
  document.getElementById('fPrice').value = STATE.editor.price;
  document.getElementById('fDiscount').value = STATE.editor.discount;
  document.getElementById('fWhatsapp').value = STATE.editor.whatsapp;
  document.getElementById('fAddress').value = STATE.editor.address;
  document.getElementById('logoUpload').innerHTML = STATE.editor.logo ? `<img src="${STATE.editor.logo}">` : '➕';
  renderSlotGrid(); renderColorSwatches(); renderTextColorSwatches(); renderPillColorSwatches(); renderProductColorSwatches(); renderBorderlessToggle(); renderFontChips(); renderLayoutChips(); renderStickerLibrary(); renderBadgeLibrary(); renderShapeLibrary(); renderStickerControls(); renderElementControls(); renderMlQuick(); renderEnQuick(); renderTextControls(); renderTextLayerChips();
  updatePlanBanner(); setEditorTab('photos'); resetZoom();
  historyStack = []; redoStack = []; updateUndoRedoButtons();
  renderPoster();
}
function startShelfTagPoster() {
  STATE.editor = {
    templateId: null,
    title: 'Shelf Price Tag',
    layout: 'shelftag',
    layoutType: 'grid',
    theme: '#FFFFFF',
    themeType: 'solid', 
    themeGradient: GRADIENT_PRESETS[0].colors,
    font: 'display',
    shopName: STATE.profile.shop_name || 'offer poster studio ',
    headline: 'MEGA OFFER',
    dateRange: '25 MAY 2024', 
    price: '279', 
    discount: '13% OFF',
    whatsapp: STATE.profile.whatsapp || '',
    address: STATE.profile.address || '',
    logo: STATE.profile.logo_url || null,
    logoScale: 1, logoWidthScale: 1, logoHeightScale: 1, logoX: 0.85, logoY: 0.08,
    heroBanner: null,
    stickers: [],
    texts: defaultTextLayers(),
    slots: [{
      x: 0, y: 0, w: 1, h: 1, offX: 0.5, offY: 0.5, zoom: 1,
      img: STATE.products && STATE.products.length ? STATE.products[0].image_url : DEMO_STOCK_IMAGES[0],
      mrp: '320', 
      offerPrice: '279', 
      offerText: 'AASHIRVAAD ATTA 5 KG'
    }],
    id: uid(), 
    dbId: null
  };
  
  enterEditor();
  toast('Professional Shelf Tag loaded!');
}
function startBoldSalePoster(id) {
  const preset = BOLD_POSTER_PRESETS.find(p => p.id === id); if (!preset) return;
  const grad = GRADIENT_PRESETS.find(g => g.id === preset.themeGradientId);
  STATE.editor = blankEditorState(null);
  STATE.editor.title = preset.title;
  STATE.editor.themeType = 'gradient';
  STATE.editor.themeGradient = grad ? grad.colors : STATE.editor.themeGradient;
  STATE.editor.font = preset.font;
  STATE.editor.headline = preset.headline;
  STATE.editor.dateRange = preset.dateRange || '';
  STATE.editor.discount = preset.discount || '';
  STATE.editor.stickers = (preset.badges || []).map(b => {
    const bp = BADGE_PRESETS.find(x => x.id === b.presetId) || BADGE_PRESETS[0];
    return {
      id: uid(), badge: true, badgeId: b.presetId,
      shape: bp.shape, lines: [...bp.lines], bg: bp.bg, fg: bp.fg,
      x: b.x, y: b.y, scale: b.scale || 1, rotation: b.rotation || 0
    };
  });
  enterEditor();
  toast(preset.title + ' banner loaded!');
}
function renderBoldSaleRow() {
  const row = document.getElementById('boldSaleRow'); if (!row) return;
  row.innerHTML = BOLD_POSTER_PRESETS.map(p => `
    <div class="tcard" onclick="startBoldSalePoster('${p.id}')">
      <div class="thumb" style="background:${p.thumb};display:flex;align-items:center;justify-content:center;">
        <span class="badge">BOLD</span>
        <div class="tlabel" style="text-shadow:0 2px 6px rgba(0,0,0,.6);">${escapeHtml(p.title)}</div>
      </div>
      <div class="meta"><div class="cat">Ready-made banner</div>
        <button class="use-btn" onclick="event.stopPropagation();startBoldSalePoster('${p.id}')">Create Banner</button>
      </div>
    </div>
  `).join('');
}
function startSingleProductPoster(id) {
  const preset = SINGLE_PRODUCT_PRESETS.find(p => p.id === id); if (!preset) return;
  const grad = GRADIENT_PRESETS.find(g => g.id === preset.themeGradientId);
  STATE.editor = blankEditorState(null);
  STATE.editor.title = preset.title;
  STATE.editor.layout = '1';
  STATE.editor.layoutType = 'grid';
  STATE.editor.borderless = true;
  STATE.editor.themeType = 'gradient';
  STATE.editor.themeGradient = grad ? grad.colors : STATE.editor.themeGradient;
  STATE.editor.font = preset.font;
  STATE.editor.headline = preset.headline;
  STATE.editor.dateRange = preset.dateRange || '';
  STATE.editor.discount = preset.discount || '';
  const rect = getSlotRects('1', 'grid')[0];
  const demoImg = STATE.products && STATE.products.length
    ? STATE.products[preset.demoImg % STATE.products.length].image_url
    : DEMO_STOCK_IMAGES[preset.demoImg % DEMO_STOCK_IMAGES.length];
  STATE.editor.slots = [{
    ...rect, offX: 0.5, offY: 0.5, zoom: 1,
    img: demoImg, mrp: preset.mrp || '', offerPrice: preset.offerPrice || ''
  }];
  STATE.editor.stickers = (preset.badges || []).map(b => {
    const bp = BADGE_PRESETS.find(x => x.id === b.presetId) || BADGE_PRESETS[0];
    return {
      id: uid(), badge: true, badgeId: b.presetId,
      shape: bp.shape, lines: [...bp.lines], bg: bp.bg, fg: bp.fg,
      x: b.x, y: b.y, scale: b.scale || 1, rotation: b.rotation || 0
    };
  });
  enterEditor();
  toast(preset.title + ' template loaded — tap the photo to replace it!');
}
function renderSingleProductRow() {
  const row = document.getElementById('singleProductRow'); if (!row) return;
  row.innerHTML = SINGLE_PRODUCT_PRESETS.map(p => `
    <div class="tcard" onclick="startSingleProductPoster('${p.id}')">
      <div class="thumb" style="background-image:url('${(STATE.products && STATE.products.length ? STATE.products[p.demoImg % STATE.products.length].image_url : DEMO_STOCK_IMAGES[p.demoImg % DEMO_STOCK_IMAGES.length])}');">
        <span class="badge">1 PHOTO</span>
        <div class="tlabel">${escapeHtml(p.title)}</div>
      </div>
      <div class="meta"><div class="cat">Single product template</div>
        <button class="use-btn" onclick="event.stopPropagation();startSingleProductPoster('${p.id}')">Use Template</button>
      </div>
    </div>
  `).join('');
}
function exitEditor() { goto('marketplace'); }

function onFieldInput(key, value) {
  if (!inlineEditHistoryPushed) { pushHistory(); inlineEditHistoryPushed = true; }
  STATE.editor[key] = value; renderPoster();
}
function renderMlQuick() {
  document.getElementById('mlQuick').innerHTML = ML_PHRASES.map(p => `<div class="ml-chip" onclick="insertMl('${p}')">${p}</div>`).join('');
}
function insertMl(phrase) {
  pushHistory();
  STATE.editor.headline = phrase;
  document.getElementById('fHeadline').value = phrase;
  renderPoster();
}
function renderEnQuick() {
  const el = document.getElementById('enQuick'); if (!el) return;
  el.innerHTML = EN_PHRASES.map(p => `<div class="ml-chip" onclick="insertEn('${p}')">${p}</div>`).join('');
}
function insertEn(phrase) {
  pushHistory();
  STATE.editor.headline = phrase;
  document.getElementById('fHeadline').value = phrase;
  renderPoster();
}

let historyStack = [], redoStack = [];
function snapshotEditor() { const c = JSON.parse(JSON.stringify(STATE.editor)); delete c._selectedSticker; delete c._selectedText; return c; }
function pushHistory() { if (!STATE.editor) return; historyStack.push(snapshotEditor()); if (historyStack.length > 30) historyStack.shift(); redoStack = []; updateUndoRedoButtons(); }
function updateUndoRedoButtons() { document.getElementById('undoBtn').disabled = !historyStack.length; document.getElementById('redoBtn').disabled = !redoStack.length; }
function undoEdit() { if (!historyStack.length) return; redoStack.push(snapshotEditor()); STATE.editor = historyStack.pop(); ensureTexts(STATE.editor); refreshEditorUI(); updateUndoRedoButtons(); renderPoster(); }
function redoEdit() { if (!redoStack.length) return; historyStack.push(snapshotEditor()); STATE.editor = redoStack.pop(); ensureTexts(STATE.editor); refreshEditorUI(); updateUndoRedoButtons(); renderPoster(); }
function refreshEditorUI() {
  const ed = STATE.editor;
  document.getElementById('editorTitle').textContent = ed.title;
  document.getElementById('fShopName').value = ed.shopName; document.getElementById('fHeadline').value = ed.headline;
  document.getElementById('fDateRange').value = ed.dateRange; document.getElementById('fPrice').value = ed.price;
  document.getElementById('fDiscount').value = ed.discount; document.getElementById('fWhatsapp').value = ed.whatsapp;
  document.getElementById('fAddress').value = ed.address;
  document.getElementById('logoUpload').innerHTML = ed.logo ? `<img src="${ed.logo}">` : '➕';
  renderSlotGrid(); renderColorSwatches(); renderTextColorSwatches(); renderPillColorSwatches(); renderProductColorSwatches(); renderBorderlessToggle(); renderFontChips(); renderLayoutChips(); renderStickerControls(); renderElementControls(); renderTextControls(); renderTextLayerChips();
}

let pendingSlotIndex = null;
function renderSlotGrid() {
  const ed = STATE.editor;
  document.getElementById('slotGrid').innerHTML = ed.slots.map((s, i) => `
    <div class="slot-thumb ${ed._selectedSlot === i ? 'selected' : ''}" onclick="openSlotEditor(${i})">${s.img ? `<img src="${s.img}">` : '➕'}</div>`).join('');
}
function selectSlot(i) { pendingSlotIndex = i; STATE.editor._selectedSlot = i; renderSlotGrid(); document.getElementById('fileInput').click(); }
function handleFileSelect(e) {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    if (pendingSlotIndex !== null) {
      pushHistory();
      STATE.editor.slots[pendingSlotIndex].img = ev.target.result;
      STATE.editor.slots[pendingSlotIndex].imgOriginal = null;
      STATE.editor.slots[pendingSlotIndex].offX = 0.5; STATE.editor.slots[pendingSlotIndex].offY = 0.5;
      renderSlotGrid(); renderPoster();
      if (document.getElementById('sheetSlotEdit').classList.contains('show')) openSlotEditor(pendingSlotIndex);
    }
  };
  reader.readAsDataURL(file); e.target.value = '';
}
function openSlotEditor(i) {
  pendingSlotIndex = i; STATE.editor._selectedSlot = i; renderSlotGrid();
  const s = STATE.editor.slots[i];
  document.getElementById('slotEditPreview').innerHTML = s.img ? `<img src="${s.img}">` : '➕';
  document.getElementById('slotMrp').value = s.mrp || ''; document.getElementById('slotOfferPrice').value = s.offerPrice || '';
  document.getElementById('slotLibraryGrid').innerHTML = STATE.products.length ? STATE.products.map(p => `
    <div class="sticker-item" onclick="applyProductPhoto('${p.id}')" title="${escapeHtml(p.name)}"><img src="${p.image_url}"></div>`).join('')
    : `<p style="font-size:12px;color:var(--muted);grid-column:1/-1;">No product photos in the library yet.</p>`;
  const hasPrice = !!(s.mrp || s.offerPrice);
  document.getElementById('priceBoxFieldWrap').style.display = hasPrice ? 'block' : 'none';
  document.getElementById('addPriceBoxBtn').textContent = hasPrice ? '🗑 Remove Price Box' : '➕ Add Price Box';
  const hasName = !!(s.offerText && s.offerText.trim());
  document.getElementById('slotOfferText').value = s.offerText || '';
  document.getElementById('productNameFieldWrap').style.display = hasName ? 'block' : 'none';
  document.getElementById('addProductNameBtn').textContent = hasName ? '🗑 Remove Product Name' : '➕ Add Product Name';
  slotOfferTextHistoryPushed = false;
  slotPriceHistoryPushed = false;
  renderPriceStyleChips();
  renderMrpBoxColorSwatches();
  renderOfferBoxColorSwatches();
  renderProductNameBoxColorSwatches();
  renderBgRemoveControls();
  openSheet('sheetSlotEdit');
}
// Price Box (MRP + Offer Price) stays hidden until asked for, same pattern as Product Name —
// tap to reveal and type, tap again (once showing) to remove and clear both fields.
let slotPriceHistoryPushed = false;
function togglePriceBoxField() {
  if (pendingSlotIndex === null) return;
  const wrap = document.getElementById('priceBoxFieldWrap');
  const btn = document.getElementById('addPriceBoxBtn');
  const s = STATE.editor.slots[pendingSlotIndex];
  const showing = wrap.style.display !== 'none';
  if (showing) {
    pushHistory();
    s.mrp = ''; s.offerPrice = '';
    document.getElementById('slotMrp').value = ''; document.getElementById('slotOfferPrice').value = '';
    wrap.style.display = 'none';
    btn.textContent = '➕ Add Price Box';
    renderSlotGrid(); renderPoster();
  } else {
    wrap.style.display = 'block';
    btn.textContent = '🗑 Remove Price Box';
    slotPriceHistoryPushed = false;
    renderMrpBoxColorSwatches(); renderOfferBoxColorSwatches();
    setTimeout(() => document.getElementById('slotMrp').focus(), 50);
  }
}
function onSlotPriceFieldInput() {
  if (pendingSlotIndex === null) return;
  if (!slotPriceHistoryPushed) { pushHistory(); slotPriceHistoryPushed = true; }
  const s = STATE.editor.slots[pendingSlotIndex];
  s.mrp = document.getElementById('slotMrp').value.trim();
  s.offerPrice = document.getElementById('slotOfferPrice').value.trim();
  renderSlotGrid(); renderPoster();
}
// Reuses the same solid-color palette as Shapes/Badges for consistency across the editor.
function renderMrpBoxColorSwatches() {
  const row = document.getElementById('mrpBoxColorSwatches'); if (!row || pendingSlotIndex === null) return;
  const s = STATE.editor.slots[pendingSlotIndex]; const current = s.mrpColor || '#FFD23C';
  row.innerHTML = SHAPE_COLOR_CHOICES.concat(['#FFD23C']).map(c => `<div class="swatch ${current === c ? 'active' : ''}" style="background:${c};border:1.5px solid #cbd5e1;" onclick="setMrpBoxColor('${c}')"></div>`).join('');
}
function setMrpBoxColor(color) { if (pendingSlotIndex === null) return; pushHistory(); STATE.editor.slots[pendingSlotIndex].mrpColor = color; renderPoster(); renderMrpBoxColorSwatches(); }
function renderOfferBoxColorSwatches() {
  const row = document.getElementById('offerBoxColorSwatches'); if (!row || pendingSlotIndex === null) return;
  const s = STATE.editor.slots[pendingSlotIndex]; const current = s.offerColor || '#E1273B';
  row.innerHTML = SHAPE_COLOR_CHOICES.concat(['#E1273B']).map(c => `<div class="swatch ${current === c ? 'active' : ''}" style="background:${c};border:1.5px solid #cbd5e1;" onclick="setOfferBoxColor('${c}')"></div>`).join('');
}
function setOfferBoxColor(color) { if (pendingSlotIndex === null) return; pushHistory(); STATE.editor.slots[pendingSlotIndex].offerColor = color; renderPoster(); renderOfferBoxColorSwatches(); }
function renderProductNameBoxColorSwatches() {
  const row = document.getElementById('productNameBoxColorSwatches'); if (!row || pendingSlotIndex === null) return;
  const s = STATE.editor.slots[pendingSlotIndex]; const current = s.productNameColor || '';
  row.innerHTML = SHAPE_COLOR_CHOICES.map(c => `<div class="swatch ${current === c ? 'active' : ''}" style="background:${c};border:1.5px solid #cbd5e1;" onclick="setProductNameBoxColor('${c}')"></div>`).join('');
}
function setProductNameBoxColor(color) { if (pendingSlotIndex === null) return; pushHistory(); STATE.editor.slots[pendingSlotIndex].productNameColor = color; renderPoster(); renderProductNameBoxColorSwatches(); }
// Product Name stays hidden until asked for — tapping the button reveals the field to type
// into; tapping it again (once a name is showing) removes the label and clears the text.
let slotOfferTextHistoryPushed = false;
function toggleProductNameField() {
  if (pendingSlotIndex === null) return;
  const wrap = document.getElementById('productNameFieldWrap');
  const btn = document.getElementById('addProductNameBtn');
  const s = STATE.editor.slots[pendingSlotIndex];
  const showing = wrap.style.display !== 'none';
  if (showing) {
    pushHistory();
    s.offerText = '';
    document.getElementById('slotOfferText').value = '';
    wrap.style.display = 'none';
    btn.textContent = '➕ Add Product Name';
    renderPoster();
  } else {
    wrap.style.display = 'block';
    btn.textContent = '🗑 Remove Product Name';
    slotOfferTextHistoryPushed = false;
    renderProductNameBoxColorSwatches();
    setTimeout(() => document.getElementById('slotOfferText').focus(), 50);
  }
}
function onSlotOfferTextInput(value) {
  if (pendingSlotIndex === null) return;
  if (!slotOfferTextHistoryPushed) { pushHistory(); slotOfferTextHistoryPushed = true; }
  STATE.editor.slots[pendingSlotIndex].offerText = value;
  renderPoster();
}
function applyProductPhoto(productId) {
  const p = STATE.products.find(p => p.id === productId); if (!p || pendingSlotIndex === null) return;
  pushHistory();
  const s = STATE.editor.slots[pendingSlotIndex];
  s.img = p.image_url; s.imgOriginal = null; s.offX = 0.5; s.offY = 0.5;
  if (!s.mrp && p.mrp) s.mrp = String(p.mrp);
  if (!s.offerPrice && p.offer_price) s.offerPrice = String(p.offer_price);
  document.getElementById('slotMrp').value = s.mrp || '';
  document.getElementById('slotOfferPrice').value = s.offerPrice || '';
  if (s.mrp || s.offerPrice) {
    document.getElementById('priceBoxFieldWrap').style.display = 'block';
    document.getElementById('addPriceBoxBtn').textContent = '🗑 Remove Price Box';
    renderMrpBoxColorSwatches(); renderOfferBoxColorSwatches();
  }
  document.getElementById('slotEditPreview').innerHTML = `<img src="${s.img}">`;
  renderSlotGrid(); renderPoster(); renderBgRemoveControls();
  toast('Product photo applied');
}
// Background removal: shows a "Remove Background" button once a photo is picked (from
// device or the product library), and an "Undo" button after it's been applied.
function renderBgRemoveControls() {
  const box = document.getElementById('bgRemoveControls'); if (!box || pendingSlotIndex === null) return;
  const s = STATE.editor.slots[pendingSlotIndex];
  if (!s || !s.img) { box.innerHTML = ''; return; }
  box.innerHTML = s.imgOriginal
    ? `<button class="btn btn-outline btn-sm" style="flex:1;" onclick="undoBackgroundRemoval()">↩️ Undo Background Removal</button>`
    : `<button class="btn btn-outline btn-sm" style="flex:1;" id="removeBgBtn" onclick="removeSlotBackground()">🪄 Remove Background</button>`;
}
async function removeSlotBackground() {
  if (pendingSlotIndex === null) return;
  const s = STATE.editor.slots[pendingSlotIndex];
  if (!s.img) return;
  const btn = document.getElementById('removeBgBtn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Removing background…'; }
  try {
    const resultUrl = await stripBackgroundFromImage(s.img);
    pushHistory();
    s.imgOriginal = s.img;
    s.img = resultUrl;
    document.getElementById('slotEditPreview').innerHTML = `<img src="${s.img}">`;
    renderSlotGrid(); renderPoster(); renderBgRemoveControls();
    toast('Background removed — works best on plain/white backgrounds');
  } catch (err) {
    toast('Could not remove the background from this photo', true);
    renderBgRemoveControls();
  }
}
function undoBackgroundRemoval() {
  if (pendingSlotIndex === null) return;
  const s = STATE.editor.slots[pendingSlotIndex];
  if (!s.imgOriginal) return;
  pushHistory();
  s.img = s.imgOriginal;
  s.imgOriginal = null;
  document.getElementById('slotEditPreview').innerHTML = `<img src="${s.img}">`;
  renderSlotGrid(); renderPoster(); renderBgRemoveControls();
  toast('Original photo restored');
}
// Loads `src`, samples the background color from the image's outer border, then removes
// only the pixels reachable from that border through a continuous path of matching color
// (flood fill) — not every pixel in the photo that happens to share that color. This is
// what protects interior details like white text or highlights on the product itself: they
// aren't connected to the outer background region, so a plain "remove pixels near this
// color" pass would wrongly erase them, but a flood fill from the edges won't touch them.
function stripBackgroundFromImage(src) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      try {
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(im.width, im.height));
        const w = Math.max(1, Math.round(im.width * scale)), h = Math.max(1, Math.round(im.height * scale));
        const off = document.createElement('canvas'); off.width = w; off.height = h;
        const octx = off.getContext('2d');
        octx.drawImage(im, 0, 0, w, h);
        const imgData = octx.getImageData(0, 0, w, h);
        const d = imgData.data;
        const n = w * h;

        // Sample the background color from the full border perimeter (more reliable than
        // just the 4 corners when the subject sits close to one edge).
        let sr = 0, sg = 0, sb = 0, count = 0;
        const addSample = (x, y) => { const i = (y * w + x) * 4; sr += d[i]; sg += d[i + 1]; sb += d[i + 2]; count++; };
        for (let x = 0; x < w; x++) { addSample(x, 0); addSample(x, h - 1); }
        for (let y = 0; y < h; y++) { addSample(0, y); addSample(w - 1, y); }
        const avgR = sr / count, avgG = sg / count, avgB = sb / count;
        const colorDist = (i) => { const dr = d[i] - avgR, dg = d[i + 1] - avgG, db = d[i + 2] - avgB; return Math.sqrt(dr * dr + dg * dg + db * db); };

        const threshold = 46;
        const visited = new Uint8Array(n);
        const removeMask = new Uint8Array(n);
        const stack = [];
        const tryPush = (x, y) => {
          if (x < 0 || y < 0 || x >= w || y >= h) return;
          const p = y * w + x;
          if (visited[p]) return;
          visited[p] = 1;
          if (colorDist(p * 4) < threshold) { removeMask[p] = 1; stack.push(p); }
        };
        for (let x = 0; x < w; x++) { tryPush(x, 0); tryPush(x, h - 1); }
        for (let y = 0; y < h; y++) { tryPush(0, y); tryPush(w - 1, y); }
        while (stack.length) {
          const p = stack.pop();
          const x = p % w, y = (p / w) | 0;
          tryPush(x + 1, y); tryPush(x - 1, y); tryPush(x, y + 1); tryPush(x, y - 1);
        }

        // Soften just the cut edge (pixels touching a removed pixel) so it isn't jagged —
        // this deliberately does NOT touch similar-colored pixels elsewhere in the photo.
        const feather = 30;
        for (let p = 0; p < n; p++) {
          if (removeMask[p]) { d[p * 4 + 3] = 0; continue; }
          const i = p * 4;
          const dist = colorDist(i);
          if (dist < threshold + feather) {
            const x = p % w, y = (p / w) | 0;
            let nearRemoved = false;
            if (x + 1 < w && removeMask[p + 1]) nearRemoved = true;
            else if (x > 0 && removeMask[p - 1]) nearRemoved = true;
            else if (y + 1 < h && removeMask[p + w]) nearRemoved = true;
            else if (y > 0 && removeMask[p - w]) nearRemoved = true;
            if (nearRemoved) d[i + 3] = Math.round(d[i + 3] * ((dist - threshold) / feather));
          }
        }

        octx.putImageData(imgData, 0, 0);
        resolve(off.toDataURL('image/png'));
      } catch (err) { reject(err); }
    };
    im.onerror = () => reject(new Error('image load failed'));
    im.src = src;
  });
}
function saveSlotPrices() {
  if (pendingSlotIndex === null) return;
  pushHistory();
  const s = STATE.editor.slots[pendingSlotIndex];
  if (document.getElementById('priceBoxFieldWrap').style.display !== 'none') {
    s.mrp = document.getElementById('slotMrp').value.trim(); s.offerPrice = document.getElementById('slotOfferPrice').value.trim();
  }
  if (document.getElementById('productNameFieldWrap').style.display !== 'none') {
    s.offerText = document.getElementById('slotOfferText').value.trim();
  }
  renderSlotGrid(); renderPoster(); closeSheets(); toast('Photo details saved');
}
function deleteSlotContent() {
  if (pendingSlotIndex === null) return;
  pushHistory();
  const s = STATE.editor.slots[pendingSlotIndex];
  s.img = null; s.imgOriginal = null; s.mrp = ''; s.offerPrice = ''; s.offerText = '';
  s.mrpColor = null; s.offerColor = null; s.productNameColor = null;
  renderSlotGrid(); renderPoster(); closeSheets(); toast('Photo removed');
}
// Deletes the photo box itself (not just its content) — the layout loses this box entirely,
// unlike "Remove Photo" which only clears the image/price and keeps an empty box.
function deleteSlotBox() {
  if (pendingSlotIndex === null) return;
  if (STATE.editor.slots.length <= 1) { toast('At least one photo box is needed', true); return; }
  pushHistory();
  STATE.editor.slots.splice(pendingSlotIndex, 1);
  pendingSlotIndex = null;
  STATE.editor._selectedSlot = null;
  renderSlotGrid(); renderPoster(); closeSheets();
  toast('Photo box deleted');
}
function adjustSlotZoom(delta) {
  if (pendingSlotIndex === null) return;
  pushHistory();
  const s = STATE.editor.slots[pendingSlotIndex];
  s.zoom = Math.min(2.5, Math.max(0.5, (s.zoom || 1) + delta));
  renderPoster();
  toast('Photo size adjusted');
}
// Grows/shrinks the photo box i
