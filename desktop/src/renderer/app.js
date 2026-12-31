'use strict';
/* ═══════════════════════════════════════════════════════════════════════════
   Cinelab — renderer application
   Screens: home · search · detail · library · downloads · extensions · settings
   All privileged work flows through window.cinelab (see preload.js).
   ═══════════════════════════════════════════════════════════════════════════ */

const api = window.cinelab;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const debounce = (fn, ms) => {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
};
const fmtBytes = (bytes) => {
  if (!Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0; let n = bytes;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${n >= 10 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
};
const fmtTime = (totalSeconds) => {
  if (!Number.isFinite(totalSeconds)) return '0:00';
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};
const fmtDate = (ms) => {
  if (!ms) return '';
  try { return new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return ''; }
};

/* ═══════════ global state ═══════════ */
const state = {
  settings: null,
  providers: [],          // bridge providers [{internalName, name, hasMainPage, ...}]
  bridgeOk: false,
  homeLoaded: false,
  searchProviders: new Set(),
  searchQuery: '',
  searchPage: 1,
  searchHasNext: new Map(),   // provider internalName -> hasNext (last page fetched)
  searchRawItems: [],         // accumulated raw items across pages/providers (merged via unify)
  searchPending: new Set(),   // providers still resolving for the in-flight search
  searchErrors: 0,
  searchResolved: 0,
  searchTargetCount: 0,
  searchHealth: null,         // {health, lastWorking} snapshot used for ranking during one search
  searchFilter: { bucket: null, year: null }, // client-side chips (movie|series|anime, year)
  searchYears: [],            // distinct years in the current unfiltered merge (year-select options)
  detailCurrent: null,    // { provider, url, cacheKey, session }
  detailSessions: new Map(), // url -> session (one session per title, keyed by every source url)
  libraryCache: [],
  homeHeroItems: [],      // featured items collected from provider home rows
  homeHeroIndex: 0,
};

/* ═══════════ settings ═══════════ */
const ACCENTS = ['#E50914', '#B81D24', '#F40612', '#46C783', '#2EC4B6', '#B388E8', '#D6455B', '#FFFFFF'];
const SUBTITLE_COLORS = ['#FFFFFF', '#FBBF24', '#34D399', '#67E8F9'];

async function loadSettings() {
  state.settings = await api.settings.get();
  applySettings(state.settings);
}
function applySettings(s) {
  if (!s) return;
  document.documentElement.dataset.theme = s.theme || 'premiere';
  document.documentElement.dataset.reduceMotion = s.reduceMotion ? 'true' : 'false';
  document.documentElement.style.setProperty('--accent', s.accent || '#E50914');
  document.documentElement.style.setProperty('--accent-hover', shadeAccent(s.accent || '#E50914'));
}
function shadeAccent(hex) {
  // lighten toward white by ~12%
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const mix = (c, target) => Math.round(c + (target - c) * 0.14);
  const r = mix((n >> 16) & 255, 255); const g = mix((n >> 8) & 255, 255); const b = mix(n & 255, 255);
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1).toUpperCase()}`;
}
async function patchSettings(patch) {
  state.settings = await api.settings.set(patch);
  applySettings(state.settings);
  return state.settings;
}

/* ═══════════ toast / modal ═══════════ */
const MAX_TOASTS = 3;
function toast(message, type = 'info', timeout = 4200) {
  const root = $('#toast-root');
  if (!root) return;
  // Never stack more than a few toasts — on a TV (and on the settings screen)
  // a failure loop would otherwise bury the UI.
  while (root.children.length >= MAX_TOASTS) root.children[0].remove();
  const node = el('div', `toast ${type}`, message);
  root.appendChild(node);
  setTimeout(() => { node.style.opacity = '0'; node.style.transform = 'translateX(24px)'; setTimeout(() => node.remove(), 300); }, timeout);
}

/**
 * Persistent loading toast for long-running work (e.g. bridge link resolution).
 * Unlike toast(), it carries a spinner and does not auto-expire; the caller
 * decides when the work settles via the returned dismiss function.
 */
function toastLoading(message) {
  const root = $('#toast-root');
  const node = el('div', 'toast info toast-loading');
  const spinner = el('div', 'spinner toast-spinner');
  spinner.setAttribute('aria-hidden', 'true');
  const text = el('span', 'toast-text', message);
  node.setAttribute('role', 'status');
  node.append(spinner, text);
  root.appendChild(node);
  return () => {
    node.style.opacity = '0';
    node.style.transform = 'translateX(24px)';
    setTimeout(() => node.remove(), 300);
  };
}

/**
 * Undoable action toast (Section 8: auto jsDelivr switch). Stays up until the
 * user acts or dismisses; the message itself is the undo affordance.
 */
function toastWithAction(message, actionLabel, onAction, timeout = 15000, successMessage = 'Restoring direct downloads') {
  const root = $('#toast-root');
  const node = el('div', 'toast info toast-actionable');
  const text = el('span', 'toast-text', message);
  const btn = el('button', 'toast-action-btn', actionLabel);
  btn.type = 'button';
  const dismiss = () => { node.style.opacity = '0'; node.style.transform = 'translateX(24px)'; setTimeout(() => node.remove(), 300); };
  btn.onclick = async () => {
    btn.disabled = true;
    try { await onAction(); toast(successMessage, 'success'); } catch (err) { toast(`Action failed: ${(err && err.message) || err}`, 'error'); }
    dismiss();
  };
  const close = el('button', 'toast-dismiss', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Dismiss');
  close.onclick = dismiss;
  node.append(text, btn, close);
  root.appendChild(node);
  setTimeout(dismiss, timeout);
}

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isModalVisibleDeep(n, card) {
  for (let node = n; node && node !== card.parentElement; node = node.parentElement) {
    if (node.hidden) return false;
    if (typeof getComputedStyle === 'function') {
      const cs = getComputedStyle(node);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    }
  }
  return true;
}

function modalFocusableItems(card) {
  return [...card.querySelectorAll(FOCUSABLE_SELECTOR)].filter((n) => isModalVisibleDeep(n, card));
}

function openModal(buildContent, onClose) {
  const root = $('#modal-root');
  const card = $('#modal-card');
  card.innerHTML = '';
  // Remember what had focus so it can be restored when the dialog closes.
  const restoreFocusTo = document.activeElement && document.activeElement.isConnected ? document.activeElement : null;
  buildContent(card, closeModal);
  card._onclose = typeof onClose === 'function' ? onClose : null;
  card._restoreFocus = () => {
    try { if (restoreFocusTo && restoreFocusTo.isConnected) restoreFocusTo.focus({ preventScroll: true }); } catch { /* focus unavailable */ }
  };
  root.hidden = false;
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeModal(); return; }
    if (e.key !== 'Tab') return;
    // Keep keyboard focus inside the dialog until it closes.
    const items = modalFocusableItems(card);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = card.contains(active);
    if (e.shiftKey) {
      if (!inside || active === first) { e.preventDefault(); try { last.focus(); } catch { /* ignore */ } }
    } else if (!inside || active === last) {
      e.preventDefault(); try { first.focus(); } catch { /* ignore */ }
    }
  }
  document.addEventListener('keydown', onKey);
  $('#modal-backdrop', root).onclick = closeModal;
  card._cleanup = () => document.removeEventListener('keydown', onKey);
  // Move focus into the dialog — unless buildContent already did (e.g. the name input).
  requestAnimationFrame(() => {
    if (document.activeElement && card.contains(document.activeElement)) return;
    const items = modalFocusableItems(card);
    const target = items[0] || card;
    try { target.focus({ preventScroll: true }); } catch { /* focus unavailable */ }
  });
}
function closeModal() {
  const root = $('#modal-root');
  const card = $('#modal-card');
  if (card._cleanup) card._cleanup();
  card._cleanup = null;
  const onclose = card._onclose;
  card._onclose = null;
  if (onclose) {
    // Modal closed without picking anything (Escape, backdrop, Cancel).
    try { onclose(); } catch (err) { console.error('[modal] onclose failed:', err); }
  }
  card.classList.remove('palette');
  root.hidden = true;
  // Hand focus back to whatever opened the dialog.
  const restore = card._restoreFocus;
  card._restoreFocus = null;
  if (restore) restore();
  // Any update prompt queued behind this dialog can show now.
  try { flushUpdatePromptQueue(); } catch (err) { console.error('[update] queue flush failed:', err); }
}
function confirmModal(title, body, confirmLabel = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    // Every close path — Confirm, Cancel, Escape, backdrop — must settle this
    // promise exactly once. Previously only the buttons did; Escape/backdrop
    // left callers awaiting forever.
    let settled = false;
    const settle = (value) => { if (settled) return; settled = true; resolve(value); };
    openModal((card, close) => {
      card.appendChild(el('h2', null, title));
      const p = el('p', null, body);
      card.appendChild(p);
      const actions = el('div', 'modal-actions');
      const cancel = el('button', 'btn btn-ghost', 'Cancel');
      const confirm = el('button', danger ? 'btn btn-danger' : 'btn btn-accent', confirmLabel);
      cancel.type = 'button';
      confirm.type = 'button';
      cancel.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); settle(false); close(); };
      confirm.onclick = () => { settle(true); close(); };
      actions.append(cancel, confirm);
      card.appendChild(actions);
    }, () => settle(false));
  });
}

/** Single-text-field modal (list names etc.). Resolves to the trimmed value, or null when cancelled. */
function nameModal({ title, label, initial = '', placeholder = '', confirmLabel = 'Save', maxLength = 60 }) {
  return new Promise((resolve) => {
    openModal((card, close) => {
      card.appendChild(el('h2', null, title));
      card.appendChild(el('label', 'field-label', label));
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'text-input name-modal-input';
      input.value = initial;
      input.placeholder = placeholder;
      input.maxLength = maxLength;
      input.autocomplete = 'off';
      input.spellcheck = false;
      const actions = el('div', 'modal-actions');
      const cancel = el('button', 'btn btn-ghost', 'Cancel');
      const confirm = el('button', 'btn btn-accent', confirmLabel);
      cancel.type = 'button';
      confirm.type = 'button';
      const submit = () => { const v = input.value.replace(/\s+/g, ' ').trim(); resolve(v || null); close(); };
      cancel.onclick = (ev) => { ev.preventDefault(); resolve(null); close(); };
      confirm.onclick = submit;
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } });
      actions.append(cancel, confirm);
      card.append(input, actions);
      requestAnimationFrame(() => { try { input.focus(); input.select(); } catch { /* focus unavailable */ } });
    }, () => resolve(null));
  });
}

/**
 * Source picker for the detail screen (Android SourceSheetBuilder analogue).
 * Lists every source for this title, best first: health dot (grey/green/
 * amber/red), provider name, measured stats — the top row gets a "Best source"
 * tag. Picking a source remembers it per title and reloads the screen.
 */
async function openSourcePicker() {
  const cur = state.detailCurrent;
  if (!cur || !cur.session) return;
  const healthApi = window.CinelabSourceHealth;
  const unifyApi = window.CinelabUnify;
  const session = cur.session;
  let health = {}; let lastWorking = {};
  try {
    const all = api.sourceHealth ? await api.sourceHealth.getAll() : null;
    health = all?.health || {};
    lastWorking = all?.lastWorking || {};
  } catch { /* health unavailable — list first-seen order */ }
  const cacheKey = cur.cacheKey || (unifyApi ? unifyApi.cacheKeyOf(session.title || cur.url) : String(cur.url));
  const ranked = healthApi
    ? healthApi.rankSources(session.sources, cacheKey, health, lastWorking)
    : session.sources.slice();
  openModal((card, close) => {
    card.appendChild(el('h2', null, 'Choose source'));
    const p = el('p', null, 'Cinelab remembers which sources work for this title. Your pick is loaded now and remembered next time.');
    card.appendChild(p);
    const list = el('div', 'source-picker-list');
    ranked.forEach((source, index) => {
      const entry = health[source.apiName];
      const st = healthApi ? healthApi.statusOf(entry) : { dot: 'grey', text: 'Not played yet' };
      const isCurrent = source.apiName === cur.provider;
      const row = el('button', `source-picker-row${isCurrent ? ' active' : ''}`);
      row.setAttribute('aria-label', `${providerDisplayName(source.apiName)} — ${st.text}${index === 0 ? ' (best source)' : ''}`);
      const dot = el('span', `health-dot ${st.dot}`);
      dot.setAttribute('aria-hidden', 'true');
      row.appendChild(dot);
      const name = el('span', 'source-picker-name', providerDisplayName(source.apiName));
      row.appendChild(name);
      const stats = el('span', 'source-picker-stats', st.text);
      row.appendChild(stats);
      if (index === 0) row.appendChild(el('span', 'source-picker-tag', 'Best source'));
      if (isCurrent) row.appendChild(el('span', 'source-picker-tag current', 'Current'));
      row.onclick = async () => {
        close();
        try { await api.sourceHealth?.setLastWorking(cacheKey, source.apiName); } catch { /* non-fatal */ }
        session.pickedSource = source.apiName;
        session.tried = new Set(); // manual pick — nothing failed yet
        renderDetail(source.apiName, source.url);
      };
      list.appendChild(row);
    });
    card.appendChild(list);
  });
}

/* ═══════════ navigation / router ═══════════ */
const routes = ['home', 'explore', 'search', 'detail', 'library', 'downloads', 'extensions', 'settings'];
function navigate(hash) {
  if (location.hash === hash) renderRoute();
  else location.hash = hash;
}
function routeParts() {
  const raw = (location.hash || '#/home').replace(/^#\/?/, '');
  return raw.split('/').filter(Boolean);
}
function renderRoute() {
  // Navigating away from Home stops the background provider sweep: the bridge
  // serves interactive calls (load, loadLinks, search) ahead of it, and the
  // sweep abandons anything that hadn't started yet.
  state.homeGeneration = (state.homeGeneration || 0) + 1;
  const parts = routeParts();
  const screen = routes.includes(parts[0]) ? parts[0] : 'home';
  for (const name of routes) {
    const node = $(`#screen-${name}`);
    if (node) node.hidden = name !== screen;
  }
  $$('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.nav === screen));
  if (screen === 'home') renderHome();
  else if (screen === 'explore') renderExplore();
  else if (screen === 'library') renderLibrary();
  else if (screen === 'downloads') renderDownloads();
  else if (screen === 'extensions') renderExtensions();
  else if (screen === 'settings') renderSettings();
  else if (screen === 'detail') renderDetail(parts[1] || '', decodeURIComponent(parts.slice(2).join('/') || ''));
  else if (screen === 'search') {
    const q = searchInput.value.trim();
    $('#search-history').hidden = !!q;
    if (!q) { hideSuggestions(); renderHistory(); }
  }
}
function go(route) { navigate(`#/${route}`); }
function rememberDetailSession(session) {
  for (const source of session.sources) {
    if (source && source.url) state.detailSessions.set(source.url, session);
  }
  // Bound the map — sessions are small, but a long session shouldn't grow it forever.
  while (state.detailSessions.size > 120) {
    const oldest = state.detailSessions.keys().next().value;
    state.detailSessions.delete(oldest);
  }
}

/**
 * Automatic source fallback (Android fallbackToNextSource analogue). The failed
 * provider is recorded as tried (anything that actually failed), then the
 * next-ranked source for this title is selected and the detail screen is
 * reloaded on it. Returns true when a fallback load was started — callers must
 * then return without posting their own failure UI (the screen stays in the
 * loading state).
 */
async function fallbackToNextSource(failedProvider, detailUrl) {
  const session = state.detailSessions.get(detailUrl);
  if (!session) return false;
  const cacheKey = window.CinelabUnify
    ? window.CinelabUnify.cacheKeyOf(session.title || detailUrl)
    : String(detailUrl);
  let health = {}; let lastWorking = {};
  try {
    const all = api.sourceHealth ? await api.sourceHealth.getAll() : null;
    health = all?.health || {};
    lastWorking = all?.lastWorking || {};
  } catch { /* keep first-seen order */ }
  const ranked = window.CinelabSourceHealth
    ? window.CinelabSourceHealth.rankSources(session.sources, cacheKey, health, lastWorking)
    : session.sources.slice();
  const priorTried = session.tried; // failures from earlier attempts, excluding the current one
  session.tried = new Set([...priorTried, failedProvider]);
  const next = window.CinelabSourceFallback
    ? window.CinelabSourceFallback.nextSource(ranked, failedProvider, priorTried)
    : null;
  if (!next) return false;
  // One-shot: the next renderDetail honours this pick even if re-ranking would choose otherwise.
  session.fallbackTo = next.apiName;
  if (session.pickedSource === failedProvider) session.pickedSource = null; // the manual pick just failed
  toast('Switching to a faster source…', 'info');
  renderDetail(next.apiName, next.url);
  return true;
}

function detailSourcesFor(provider, item) {
  if (item && Array.isArray(item._sources) && item._sources.length) return item._sources;
  return [{
    apiName: provider,
    url: item?.url || '',
    name: item?.name || '',
    year: item?.year ?? null,
    quality: item?.quality ?? null,
  }];
}

/**
 * Opens the detail screen for a card. Sources are resolved (unified cards carry
 * the full set; everything else is a single-source card), remembered for every
 * source url, and the screen auto-loads the best-ranked source unless the user
 * picked one by hand.
 */
async function goDetail(provider, item) {
  const url = item?.url;
  if (!url) return;
  const sources = detailSourcesFor(provider, item);
  const session = {
    title: item?.name || '',
    sources,
    tried: new Set(), // sources actually attempted and failed, in order
    pickedSource: null, // set when the user explicitly picks in the picker
  };
  rememberDetailSession(session);
  let target = { apiName: provider, url };
  try {
    const healthApi = window.CinelabSourceHealth;
    const unifyApi = window.CinelabUnify;
    if (healthApi && unifyApi && api.sourceHealth) {
      const { health, lastWorking } = await api.sourceHealth.getAll();
      const ranked = healthApi.rankSources(sources, unifyApi.cacheKeyOf(session.title || url), health, lastWorking);
      if (ranked.length) target = { apiName: ranked[0].apiName, url: ranked[0].url };
    }
  } catch { /* health unavailable — keep the clicked provider */ }
  navigate(`#/detail/${encodeURIComponent(target.apiName)}/${encodeURIComponent(target.url)}`);
}

/* ═══════════ bridge helpers ═══════════ */
async function refreshBridge() {
  const dot = $('#bridge-dot'); const text = $('#bridge-text');
  try {
    const res = await api.bridge.providers();
    state.providers = (res && res.providers) || [];
    state.bridgeOk = true;
    dot.className = 'bridge-dot ok';
    text.textContent = `Bridge · ${state.providers.length} provider${state.providers.length === 1 ? '' : 's'}`;
  } catch (err) {
    state.providers = [];
    state.bridgeOk = false;
    dot.className = 'bridge-dot err';
    text.textContent = 'Bridge offline';
  }
  updateBridgeBar();
  // Keep the search provider chips in sync with reality: the bridge can come
  // up after the search screen was built (first boot, retry, extension
  // install/remove), and the chips must not stay empty for the session.
  renderSearchScope().catch(() => {});
  return state.bridgeOk;
}
function updateBridgeBar() {
  const dot = $('#bridge-bar-dot'); const text = $('#bridge-bar-text');
  if (!dot || !text) return;
  if (state.bridgeOk) {
    dot.className = 'bridge-dot ok';
    text.textContent = `Bridge connected — ${state.providers.length} provider${state.providers.length === 1 ? '' : 's'} loaded from ${new Set(state.providers.map((p) => p.pluginInternalName || p.internalName)).size} extension(s)`;
  } else {
    dot.className = 'bridge-dot err';
    text.textContent = 'Bridge offline — extension content is unavailable. Check that a JRE is bundled or install Java 21+.';
  }
}
async function mediaUrl(url, headers) {
  if (!url) return '';
  try {
    return await api.mediaUrl(url, headers || undefined);
  } catch {
    return url;
  }
}
/**
 * Loopback-proxy media carries Access-Control-Allow-Origin: * — request it with
 * crossorigin="anonymous" so the audio analyser gets real samples instead of the
 * zeros a no-cors element is forced to emit (no-cors is why "No sound on this
 * stream" toasted on streams with perfectly audible audio). Raw-URL fallbacks keep
 * the default so CORS can never block playback outright.
 */
function applyMediaCrossOrigin(src) {
  try {
    if (src && /^http:\/\/(127\.0\.0\.1|localhost):\d+\//.test(src)) video.crossOrigin = 'anonymous';
    else video.removeAttribute('crossorigin');
  } catch { /* never break playback over a media attribute */ }
}

function posterUrl(item, sizePx) {
  // Most posters are plain https; only route through the proxy when headers exist.
  const url = item.posterUrl;
  if (!url) return Promise.resolve(null);
  return item.posterHeaders && Object.keys(item.posterHeaders).length
    ? mediaUrl(url, item.posterHeaders)
    : Promise.resolve(url);
}

/* ═══════════ poster cards ═══════════ */
/**
 * Unified search card: displays the cleaned title, keeps the merged source
 * list on the node for goDetail, and shows an "N sources" chip when more than
 * one provider carries the title.
 */
function unifiedCardNode(card) {
  const unifyApi = window.CinelabUnify;
  const cleaned = unifyApi ? unifyApi.cleanDisplayTitle(card.name) : null;
  const displayName = cleaned || card.name || 'Untitled';
  const node = posterCardNode({ ...card, name: displayName, _sources: card.sources }, card.apiName);
  const sources = Array.isArray(card.sources) ? card.sources : [];
  if (sources.length > 1) {
    node.appendChild(el('div', 'sources-chip', `${sources.length} sources`));
  }
  return node;
}

/** Client-side filter bucket. Series covers cartoon/AsianDrama/documentary per brief. */
function filterBucketOf(type) {
  const t = String(type || '').toLowerCase().replace(/[^a-z]/g, '');
  if (t === 'movie' || t === 'film') return 'movie';
  if (t === 'tvseries' || t === 'series' || t === 'tvshow' || t === 'show' || t === 'cartoon' || t === 'asiandrama' || t === 'documentary') return 'series';
  if (t === 'anime' || t === 'animemovie' || t === 'animeseries') return 'anime';
  return null; // unknown types stay visible in every bucket (parser quirks must not hide results)
}

function passesSearchFilter(card, bucket, year) {
  if (bucket) {
    const b = filterBucketOf(card.type);
    if (b !== null && b !== bucket) return false;
  }
  if (year != null && (card.year == null || Number(card.year) !== year)) return false;
  return true;
}

/** Home type-filter bucket for a provider item's TvType. */
function homeTypeBucket(type) {
  const t = String(type || '').toLowerCase().replace(/[^a-z]/g, '');
  if (t === 'movie' || t === 'film') return 'movie';
  if (['tvseries', 'tvshow', 'tvseriesweb', 'webseries', 'web', 'series', 'television', 'asiandrama', 'asianliveaction', 'documentary'].includes(t)) return 'series';
  if (['anime', 'ova', 'ona', 'animemovie', 'cartoon', 'special'].includes(t)) return 'anime';
  if (t.startsWith('live')) return 'live';
  return 'other';
}

function posterCardNode(item, provider) {
  const card = el('div', 'poster-card');
  card.dataset.filterType = homeTypeBucket(item && item.type);
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', item.name || 'title');
  const fallback = el('div', 'poster-fallback', (item.name || '?').trim().charAt(0).toUpperCase());
  card.appendChild(fallback);
  posterUrl(item).then((src) => {
    if (!src) return;
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = item.name || '';
    img.src = src;
    img.onerror = () => img.remove();
    img.onload = () => { fallback.hidden = true; };
    card.appendChild(img);
  });
  const meta = el('div', 'poster-meta');
  if (item.type) meta.appendChild(el('div', 'poster-type', String(item.type)));
  meta.appendChild(el('div', null, item.name || 'Untitled'));
  card.appendChild(meta);
  card.addEventListener('click', () => goDetail(provider, item));
  card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goDetail(provider, item); } });
  return card;
}



/** Session cache of visible library membership (hidden resume markers don't count),
 *  so re-created buttons paint the right label synchronously instead of flashing. */
let libraryMembership = null; // Map<key, bool>
function cachedMembership(key) { return libraryMembership && libraryMembership.has(key) ? libraryMembership.get(key) : null; }
function setMembership(key, value) {
  if (!libraryMembership) libraryMembership = new Map();
  libraryMembership.set(key, !!value);
}
function rememberLibraryList(list) {
  libraryMembership = new Map((list || []).map((e) => [e && e.key, !(e && e.hidden)]));
}

async function continueWatchingEntries() {
  const library = await api.library.list();
  rememberLibraryList(library);
  state.libraryCache = library;
  let allProgress = [];
  try { allProgress = (api.progress.list ? await api.progress.list() : []) || []; } catch { allProgress = []; }
  const progressByKey = new Map(allProgress.map((p) => [p.key, p]));
  const entries = [];
  for (const entry of library) {
    if (!adultContentAllowed() && isAdultItem(entry)) continue;
    let progress = progressByKey.get(entry.key) || null;
    if (!progress) {
      // Episodic titles store progress as `<key>::<season>::<episode>` — the show
      // itself has no plain-key record, so pick the most recent episode instead.
      const prefix = `${entry.key}::`;
      let best = null;
      for (const p of allProgress) {
        if (!p || typeof p.key !== 'string' || p.key.indexOf(prefix) !== 0) continue;
        if (!best || (p.at || 0) > (best.at || 0)) best = p;
      }
      progress = best;
    }
    if (progress && progress.positionMs > 10000 && (!progress.durationMs || progress.positionMs / progress.durationMs < 0.95)) {
      entries.push({ entry, progress });
    }
  }
  return entries;
}

/** Clear one Continue Watching entry: delete the title's progress record and all
 *  `<key>::<season>::<episode>` episode records hanging off it. Hidden resume-marker
 *  library entries are kept (they are invisible and re-arm on next play); visible
 *  bookmarks are never touched. */
async function removeFromContinueWatching(key) {
  let all = [];
  try { all = (api.progress.list ? await api.progress.list() : []) || []; } catch { all = []; }
  const keys = new Set([key]);
  for (const p of all) {
    if (p && typeof p.key === 'string' && p.key.startsWith(`${key}::`)) keys.add(p.key);
  }
  const failed = [];
  for (const k of keys) {
    try { await api.progress.clear(k); } catch { failed.push(k); }
  }
  if (failed.length) {
    // The card stays visible so the user can retry — pretending the removal
    // succeeded would let the title resurface later via the stale record.
    throw new Error(`couldn’t clear ${failed.length} progress record${failed.length === 1 ? '' : 's'}`);
  }
}

async function renderContinueBlock(container, { onEmpty } = {}) {
  container.innerHTML = '';
  const entries = await continueWatchingEntries();
  if (!entries.length) { container.hidden = true; if (onEmpty) onEmpty(); return; }
  container.hidden = false;
  const title = el('div', 'section-row-title', 'Continue watching');
  title.style.marginBottom = '10px';
  container.appendChild(title);
  const row = el('div', 'continue-grid');
  for (const { entry, progress } of entries) {
    const card = posterCardNode({ name: entry.name, url: entry.url, posterUrl: entry.posterUrl, posterHeaders: entry.posterHeaders || null, type: entry.type }, entry.provider);
    if (progress.durationMs > 0) {
      const strip = el('div', 'progress-strip');
      const fill = el('div');
      fill.style.width = `${Math.min(100, (progress.positionMs / progress.durationMs) * 100)}%`;
      strip.appendChild(fill);
      card.appendChild(strip);
    }
    const remove = el('button', 'continue-remove');
    remove.type = 'button';
    remove.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    remove.title = 'Remove from Continue Watching';
    remove.setAttribute('aria-label', `Remove ${entry.name || 'this title'} from Continue Watching`);
    remove.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation(); // never navigate to the detail screen
      if (remove.disabled) return;
      remove.disabled = true;
      try {
        await removeFromContinueWatching(entry.key);
      } catch (err) {
        remove.disabled = false;
        toast(`Couldn’t remove: ${(err && err.message) || err}`, 'error');
        return;
      }
      card.remove();
      if (!row.querySelector('.poster-card')) {
        container.hidden = true;
        if (onEmpty) onEmpty();
      }
    });
    card.appendChild(remove);
    row.appendChild(card);
  }
  container.appendChild(row);
}

/**
 * Android gates NSFW providers/items behind enable_nsfw_on_providers_key
 * (default false). Mirror it for the desktop: TvType.NSFW items are hidden
 * from discovery surfaces unless the user enables them in Settings.
 */
function isAdultItem(item) {
  const t = String((item && item.type) || '').toLowerCase().replace(/[^a-z]/g, '');
  return t === 'nsfw' || t === 'hentai' || t === 'adult' || t === '18plus';
}

/** True when the user opted into adult content (Settings → Show adult content). */
function adultContentAllowed() {
  return !!(state.settings && state.settings.showAdult);
}

/** Drop NSFW-typed items from any content list unless the setting is on. */
function withoutAdultItems(items) {
  return adultContentAllowed() ? items : (items || []).filter((item) => !isAdultItem(item));
}

const ADULT_PROVIDER_TYPES = new Set(['nsfw', 'hentai', 'adult', '18plus']);
/** True when the plugin itself declares an NSFW-ish TvType (Android hides these with NSFW off). */
function isAdultProvider(provider) {
  const types = Array.isArray(provider && provider.supportedTypes) ? provider.supportedTypes : [];
  return types.some((t) => ADULT_PROVIDER_TYPES.has(String(t).toLowerCase().replace(/[^a-z0-9]/g, '')));
}
/** True when the user flagged this extension as adult in Extensions → installed card. */
function isAdultExtension(provider) {
  const list = state.settings && Array.isArray(state.settings.adultExtensions) ? state.settings.adultExtensions : [];
  return list.includes(provider && (provider.pluginInternalName || provider.internalName));
}
/** Providers visible with the current adult-content setting. Non-adult content is never hidden. */
function visibleProviders() {
  if (adultContentAllowed()) return state.providers;
  return state.providers.filter((p) => !isAdultProvider(p) && !isAdultExtension(p));
}

const HERO_KNOWN_TYPES = new Set(['movie', 'tvseries', 'tvshow', 'tvseriesweb', 'webseries', 'web series', 'series', 'film', 'anime', 'cartoon', 'asiandrama', 'documentary', 'nsfw']);

function heroTypeLabel(type) {
  const t = String(type || '').trim().toLowerCase();
  if (!t) return null;
  if (HERO_KNOWN_TYPES.has(t)) {
    // present nicely where there is a canonical label
    const LABELS = { tvseries: 'TV Series', tvshow: 'TV Series', film: 'Movie', webseries: 'Web Series', anime: 'Anime', cartoon: 'Cartoon', asiandrama: 'Asian Drama', documentary: 'Documentary', nsfw: 'NSFW', movie: 'Movie', series: 'Series' };
    return LABELS[t] || (String(type).charAt(0).toUpperCase() + String(type).slice(1));
  }
  return null;
}

function heroYearLabel(year) {
  const y = String(year || '').trim();
  return /^(19|20)\d{2}$/.test(y) ? y : null;
}

/* ═══════════ shared helpers ═══════════ */
/** Electron prefixes main-process errors with "Error invoking remote method '…': Error:". */
function cleanBridgeError(err) {
  let message = String((err && err.message) || err || 'Unknown error')
    // Electron wraps renderer-invoked IPC failures as
    // "Error invoking remote method 'channel': Error: <cause>" — never leak the wrapper.
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '');
  if (/No provider '.*' is loaded/.test(message)) return 'This provider is not loaded. Reload extensions in the Extensions tab.';
  if (/timed?\s*out/i.test(message)) return 'The provider took too long to answer.';
  // Upstream URLs must never reach the UI either — the cause stays readable without leaking hosts.
  message = message
    .replace(/(?:https?|ftp):\/\/[^\s'"<>)\]]+/gi, '[source]')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return message || 'Unknown error';
}

/** Run `worker` over `items` with at most `limit` in flight at once. */
async function runPool(items, limit, worker) {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next; next += 1;
      await worker(items[index], index);
    }
  });
  await Promise.all(lanes);
}

/** Race a promise against a client-side deadline (the bridge itself has its own timeouts). */
function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Provider timed out')), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Providers return descriptions as HTML ("Quality: HDTV<br><br>…"); show them as plain text. */
function htmlToText(html) {
  const doc = new DOMParser().parseFromString(String(html || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n\n'), 'text/html');
  return (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

/** Display name for a provider id — some providers are addressed as "<plugin>::<name>". */
function providerDisplayName(id) {
  const p = state.providers.find((x) => x.internalName === id);
  return (p && p.name) || id;
}

/** Words that say nothing about whether two titles are related. */
const TITLE_STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'in', 'on', 'to', 'part', 'movie', 'film', 'season']);
/**
 * True when a recommendation shares at least one meaningful word with the title.
 * Providers sometimes return generic or unrelated lists; better to show nothing.
 * Only judged when the title has usable words — otherwise the list is kept.
 */
function sharesWordWithTitle(candidate, title) {
  const words = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !TITLE_STOP_WORDS.has(w));
  const titleWords = new Set(words(title));
  if (!titleWords.size) return true;
  return words(candidate).some((w) => titleWords.has(w));
}

/* ═══════════ HOME screen ═══════════ */
const HOME_CACHE_MS = 10 * 60 * 1000;
const HOME_BREAKER_KEY = 'cinelab.homeBreaker.v1';

function loadHomeBreaker() {
  try {
    const breaker = JSON.parse(localStorage.getItem(HOME_BREAKER_KEY) || '{}');
    return breaker && typeof breaker === 'object' ? breaker : {};
  } catch { return {}; }
}
function saveHomeBreaker(breaker) {
  try { localStorage.setItem(HOME_BREAKER_KEY, JSON.stringify(breaker)); } catch { /* storage full or blocked */ }
}

/**
 * `force` (the Refresh/Retry buttons) ignores the cached page, the "recently failed" skip
 * list and fetches everything again. The snapshot is keyed on the provider count, the adult
 * setting AND the exact list of extensions flagged as adult, so toggling those never leaves
 * stale (possibly adult) rows.
 */
function homeLoadingNode() {
  const wrap = el('div', 'home-loading');
  wrap.setAttribute('role', 'status');
  const spinner = el('div', 'spinner');
  spinner.setAttribute('aria-hidden', 'true');
  wrap.appendChild(spinner);
  wrap.appendChild(el('span', null, 'Loading your extensions…'));
  return wrap;
}

async function renderHome(force = false) {
  const body = $('#home-body');
  const empty = $('#home-empty');
  const offline = $('#home-offline');
  // Every render supersedes any in-flight sweep: the older one goes stale at
  // its next check and stops touching the DOM. Without this, two overlapping
  // renders (bridge-ready broadcast landing while the boot render is still
  // waiting) append their rows on top of each other.
  state.homeGeneration = (state.homeGeneration || 0) + 1;
  const bootGeneration = state.homeGeneration;
  body.innerHTML = '';
  body.appendChild(homeLoadingNode()); // shown until skeletons/rows/messages replace it
  state.homeHeroItems = [];
  state.homeHeroIndex = 0;
  $('#home-hero').hidden = true;
  await refreshBridge();
  await renderContinueBlock($('#home-continue'));
  renderHomeDiscover(true).catch(() => { /* discovery is additive; provider rows still render */ }); // independent of the bridge
  if (state.homeGeneration !== bootGeneration) return; // superseded mid-boot — the newer render owns the DOM

  // Coming back to Home within a few minutes: put the rows we already built back on the page
  // instead of asking every provider again (this used to take minutes on every visit).
  const snapshot = state.homeSnapshot;
  const flaggedAdult = JSON.stringify((state.settings && Array.isArray(state.settings.adultExtensions) ? [...state.settings.adultExtensions] : []).sort());
  if (!force && snapshot && state.bridgeOk && Date.now() - snapshot.at < HOME_CACHE_MS &&
      snapshot.providerCount === state.providers.length && snapshot.adult === adultContentAllowed() &&
      snapshot.flaggedAdult === flaggedAdult) {
    body.replaceChildren(...snapshot.nodes);
    state.homeHeroItems = snapshot.heroItems.slice();
    $('#home-sub').textContent = snapshot.sub;
    offline.hidden = true;
    empty.hidden = true;
    initHomeTypeBar();
    $('#home-type-bar').hidden = false;
    applyHomeFilter();
    renderHero();
    return;
  }

  const shown = visibleProviders();
  const providers = shown.filter((p) => p.hasMainPage);
  const internalNames = new Set(shown.map((p) => p.pluginInternalName || p.internalName));
  $('#home-sub').textContent = state.bridgeOk
    ? (providers.length ? `Latest from ${internalNames.size} extension${internalNames.size === 1 ? '' : 's'}` : 'No provider on this device has a home page')
    : 'The extension bridge is offline';

  offline.hidden = state.bridgeOk;

  if (!state.bridgeOk || providers.length === 0) {
    body.innerHTML = '';
    const nothingInstalled = state.bridgeOk && state.providers.length === 0;
    if (nothingInstalled) {
      // Extensions installed but the bridge hasn't registered them yet (the
      // startup reload is still running) — show a starting state, not the
      // install empty-state. The bridge-ready broadcast / the watcher re-renders
      // this screen once providers register.
      let enabledInstalled = 0;
      try {
        const installed = api.plugins && api.plugins.list ? await api.plugins.list() : [];
        enabledInstalled = Array.isArray(installed) ? installed.filter((p) => p && p.enabled).length : 0;
      } catch { enabledInstalled = 0; }
      if (enabledInstalled > 0) {
        body.innerHTML = '<div class="loading-line"><div class="spinner"></div> Your extensions are starting…</div>';
        return;
      }
    }
    empty.hidden = !nothingInstalled;
    if (state.bridgeOk && providers.length === 0 && state.providers.length > 0) {
      body.innerHTML = shown.length === 0
        ? '<div class="loading-line">Your providers are hidden by the “Show adult content” setting — enable it in Settings to see them.</div>'
        : '<div class="loading-line">Your providers don’t expose a homepage — try Search instead.</div>';
      return;
    }
    if (!state.bridgeOk) {
      empty.hidden = true;
    }
    return;
  }
  empty.hidden = true;

  // Skeleton rows while loading — removed as soon as every provider settles
  // (or the slowest one times out) and the hero is refreshed progressively.
  body.innerHTML = '';
  for (let i = 0; i < 2; i += 1) {
    const skeletonSection = el('div', 'section-row');
    skeletonSection.appendChild(el('div', 'skeleton', ''));
    skeletonSection.firstChild.style.cssText = 'height: 300px; aspect-ratio: auto;';
    body.appendChild(skeletonSection);
  }

  // Providers load a few at a time (bounded). Rows appear as soon as they
  // arrive, the grey placeholders go away with the first real row, and failures
  // are collected into ONE folded list at the end instead of many error rows
  // pushing the real content off screen. Navigating away stops dispatching:
  // in-flight home calls whose results nobody awaits anymore are ignored.
  // Providers that answered last time go first; providers that failed twice in a row are
  // skipped for 30 minutes (Retry clears that), so one dead site no longer costs 30 s per visit.
  const breakerApi = window.CinelabHomeBreaker;
  const breaker = force ? {} : loadHomeBreaker();
  if (breakerApi) breakerApi.prune(breaker, Date.now());
  const queue = breakerApi ? breakerApi.order(providers, breaker, (p) => p.internalName) : providers;
  const generation = state.homeGeneration;
  const isStale = () => generation !== state.homeGeneration;
  const failures = [];
  const dropSkeletons = () => $$('.skeleton', body).forEach((n) => n.remove());
  const HOME_CONCURRENCY = 6;
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      if (isStale()) return;
      const provider = queue[cursor];
      cursor += 1;
      if (breakerApi && breakerApi.shouldSkip(breaker, provider.internalName, Date.now())) {
        failures.push({ provider, message: 'Skipped: it failed the last times. Press Retry to try it again.' });
        continue;
      }
      try {
        const before = body.children.length;
        const res = await withTimeout(api.bridge.home(provider.internalName, 1), 25000);
        if (isStale()) return; // user moved on — don't grow a screen we can't see
        const lists = (res && res.lists) || [];
        renderHomeSections(body, provider, lists, failures);
        if (body.children.length > before) dropSkeletons();
        if (breakerApi) {
          // a provider whose every section failed counts as a failure, otherwise as a success
          const answered = lists.some((l) => !l.error);
          if (answered) breakerApi.recordSuccess(breaker, provider.internalName, Date.now());
          else breakerApi.recordFailure(breaker, provider.internalName, Date.now());
        }
      } catch (err) {
        if (isStale()) return;
        failures.push({ provider, message: cleanBridgeError(err) });
        if (breakerApi) breakerApi.recordFailure(breaker, provider.internalName, Date.now());
      }
      if (!isStale()) renderHero(); // progressive: the banner shows up as soon as any item is ready
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(HOME_CONCURRENCY, queue.length) }, () => worker()));
  } finally {
    dropSkeletons();
    if (!isStale()) {
      if (failures.length) renderHomeFailures(body, failures);
      if (body.children.length) {
        initHomeTypeBar();
        $('#home-type-bar').hidden = false;
        applyHomeFilter();
      }
      renderHero();
      state.homeLoaded = true;
      if (breakerApi) saveHomeBreaker(breaker);
    }
    if (!isStale() && body.children.length) {
      state.homeSnapshot = {
        at: Date.now(),
        nodes: Array.from(body.children),
        heroItems: (state.homeHeroItems || []).slice(),
        sub: $('#home-sub').textContent,
        providerCount: state.providers.length,
        adult: adultContentAllowed(),
        flaggedAdult,
      };
    }
  }
}

/** Folded, plain-language list of providers whose home sections failed — with a Retry button. */
function renderHomeFailures(body, failures) {
  const details = el('details', 'home-failures');
  details.appendChild(el('summary', null, `${failures.length} provider${failures.length === 1 ? '' : 's'} could not load — tap to see why`));
  for (const f of failures) {
    const line = el('div', 'home-failure-line');
    line.appendChild(el('strong', null, f.provider.name));
    line.appendChild(el('span', null, ` — ${f.message}`));
    details.appendChild(line);
  }
  const retry = el('button', 'btn btn-ghost', 'Retry');
  retry.addEventListener('click', () => renderHome(true));
  details.appendChild(retry);
  body.appendChild(details);
}

function renderHomeSections(body, provider, lists, failures) {
  for (const list of lists) {
    if (list.error) {
      if (failures) {
        failures.push({ provider, message: `${list.name ? list.name + ': ' : ''}${cleanBridgeError(list.error)}` });
        continue;
      }
      const row = el('div', 'section-row');
      const head = el('div', 'section-row-head');
      head.appendChild(el('div', 'section-row-title', `${list.name || 'Section'} · ${provider.name}`));
      head.appendChild(el('span', 'row-error', cleanBridgeError(list.error)));
      row.appendChild(head);
      body.appendChild(row);
      continue;
    }
    const rows = list.rows || (list.items ? [{ name: list.name, items: list.items }] : []);
    for (const sub of rows) {
      const items = withoutAdultItems(sub.items || []);
      if (!items.length) continue;
      const row = el('div', 'section-row');
      const head = el('div', 'section-row-head');
      const title = el('div', 'section-row-title');
      title.appendChild(document.createTextNode(sub.name || list.name || provider.name));
      title.appendChild(el('span', 'provider-tag', provider.name));
      head.appendChild(title);
      row.appendChild(head);
      const strip = el('div', 'posters');
      for (const item of items) {
        const candidateKey = String(item.url || item.id || item.name || '');
        const alreadyAdded = state.homeHeroItems.some(({ item: saved, provider: savedProvider }) => {
          const savedKey = String(saved.url || saved.id || saved.name || '');
          return savedKey && savedKey === candidateKey &&
            savedProvider.internalName === provider.internalName;
        });
        if (candidateKey && !alreadyAdded && state.homeHeroItems.length < 8) {
          state.homeHeroItems.push({ item, provider }); // items are already NSFW-filtered above
        }
        strip.appendChild(posterCardNode(item, provider.internalName));
      }
      row.appendChild(strip);
      body.appendChild(row);
    }
  }
}

/* ═══════════ home hero — swipeable carousel of featured items ═══════════ */
const heroCarousel = { hover: false, visible: true, timer: null, initialized: false };

function changeHeroSlide(direction) {
  const picks = state.homeHeroItems || [];
  if (picks.length < 2) return;
  state.homeHeroIndex = (state.homeHeroIndex + direction + picks.length) % picks.length;
  renderHero();
}

/**
 * Auto-rotate the featured banner. Chosen behaviour (skipped Android-style
 * pause heuristics that need per-frame layout reads): a slow 7 s rotation that
 * pauses on document.hidden, off the home route, outside the viewport, while
 * hovered/focused, and whenever the user prefers reduced motion (setting or
 * OS media query). Manual arrows/dots/swipes work at any time.
 */
function initHeroCarousel() {
  if (heroCarousel.initialized) return;
  heroCarousel.initialized = true;
  const hero = $('#home-hero');
  hero.addEventListener('mouseenter', () => { heroCarousel.hover = true; });
  hero.addEventListener('mouseleave', () => { heroCarousel.hover = false; });
  hero.addEventListener('focusin', () => { heroCarousel.hover = true; });
  hero.addEventListener('focusout', () => { heroCarousel.hover = false; });
  // Auto-rotation only runs where an IntersectionObserver exists — it is the
  // signal that gates the pause when the hero is scrolled out of view, and it
  // keeps environments without it (e.g. jsdom) free of recurring timers.
  if (typeof IntersectionObserver === 'function') {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        heroCarousel.visible = entry.isIntersecting && entry.intersectionRatio > 0.1;
      }
    }, { threshold: [0, 0.1, 0.5] });
    observer.observe(hero);
    heroCarousel.timer = setInterval(() => {
      if (document.hidden) return;
      const screen = $('#screen-home');
      if (screen && screen.hidden) return;
      if (!heroCarousel.visible || heroCarousel.hover) return;
      const reduce = !!(state.settings && state.settings.reduceMotion)
        || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      if (reduce) return;
      const picks = state.homeHeroItems || [];
      if (picks.length < 2) return;
      changeHeroSlide(1);
    }, 7000);
  }
}

function renderHero() {
  initHeroCarousel();
  const hero = $('#home-hero');
  const picks = state.homeHeroItems || [];

  hero.innerHTML = '';
  if (!picks.length) {
    hero.hidden = true;
    return;
  }

  state.homeHeroIndex = Math.max(
    0,
    Math.min(state.homeHeroIndex, picks.length - 1),
  );

  const pick = picks[state.homeHeroIndex];
  const { item, provider } = pick;
  const unifyApi = window.CinelabUnify;
  const title = (unifyApi && unifyApi.cleanDisplayTitle(item.name)) || item.name || 'Untitled';

  const inner = el('div', 'hero-inner');
  inner.appendChild(el('div', 'hero-kicker', 'Featured tonight'));
  inner.appendChild(el('h2', 'hero-title', title));

  const meta = el('div', 'hero-meta');
  const metaBits = [provider.name];
  const typeLabel = heroTypeLabel(item.type);
  const yearLabel = heroYearLabel(item.year);
  if (typeLabel) metaBits.push(typeLabel); // only from provider-reported type, whitelisted
  if (yearLabel) metaBits.push(yearLabel); // only 4-digit years
  metaBits.forEach((bit, i) => {
    if (i > 0) meta.appendChild(el('span', 'hero-dot'));
    meta.appendChild(el('span', null, bit));
  });
  inner.appendChild(meta);

  const actions = el('div', 'hero-actions');
  const play = el('button', 'btn btn-accent');
  play.type = 'button';
  play.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M8.5 6.5v11l9-5.5z" fill="currentColor"/></svg> Play';
  play.addEventListener('click', () => goDetail(provider.internalName, item));
  const more = el('button', 'btn btn-ghost', 'Details');
  more.type = 'button';
  more.addEventListener('click', () => goDetail(provider.internalName, item));

  // Same library key as the detail screen (`<provider>:<url>`)
  const libraryKey = `${provider.internalName}:${item.url}`;
  const myList = el('button', 'btn btn-ghost', 'My List');
  myList.type = 'button';
  const paintMyList = (member) => {
    setMembership(libraryKey, member);
    myList.textContent = member ? 'In library' : 'My List';
    myList.classList.toggle('btn-accent', member);
    myList.classList.toggle('btn-ghost', !member);
  };
  const syncMyList = async () => {
    try {
      const list = await api.library.list();
      rememberLibraryList(list);
      const entry = list.find((e) => e.key === libraryKey && !e.hidden);
      paintMyList(!!entry);
    } catch { /* leave the default label */ }
  };
  const cachedHeroMembership = cachedMembership(libraryKey);
  if (cachedHeroMembership !== null) paintMyList(cachedHeroMembership);
  myList.addEventListener('click', async () => {
    if (myList._busy) return;
    myList._busy = true;
    const target = !(libraryMembership && libraryMembership.get(libraryKey)); // optimistic flip
    paintMyList(target);
    try {
      if (!target) {
        await api.library.remove(libraryKey);
        toast('Removed from library');
      } else {
        await api.library.upsert({ key: libraryKey, provider: provider.internalName, url: item.url, name: title, posterUrl: item.posterUrl || null, posterHeaders: item.posterHeaders || null, type: item.type || null, hidden: false });
        toast('Added to library', 'success');
      }
    } catch {
      paintMyList(!target);
      toast('Library unavailable', 'error');
      myList._busy = false;
      return;
    }
    await syncMyList();
    myList._busy = false;
  });
  syncMyList();

  actions.append(play, more, myList);
  inner.appendChild(actions);
  hero.appendChild(inner);

  const art = el('div', 'hero-art');
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => art.remove();
  posterUrl(item).then((src) => {
    // Ignore a late image response if the user has already changed slides.
    if (src && (state.homeHeroItems || [])[state.homeHeroIndex] === pick) img.src = src;
    else if (!src) art.remove();
  });
  art.appendChild(img);
  hero.appendChild(art);

  if (picks.length > 1) {
    const controls = el('div', 'hero-carousel-controls');
    const previous = el('button', 'hero-carousel-arrow', '‹');
    previous.type = 'button';
    previous.setAttribute('aria-label', 'Previous featured title');
    previous.addEventListener('click', () => changeHeroSlide(-1));

    const dots = el('div', 'hero-carousel-dots');
    picks.forEach((candidate, index) => {
      const dot = el('button', 'hero-carousel-dot');
      dot.type = 'button';
      dot.classList.toggle('active', index === state.homeHeroIndex);
      dot.setAttribute('aria-label', `Show featured title ${index + 1}`);
      dot.setAttribute('aria-current', index === state.homeHeroIndex ? 'true' : 'false');
      dot.addEventListener('click', () => {
        state.homeHeroIndex = index;
        renderHero();
      });
      dots.appendChild(dot);
    });

    const next = el('button', 'hero-carousel-arrow', '›');
    next.type = 'button';
    next.setAttribute('aria-label', 'Next featured title');
    next.addEventListener('click', () => changeHeroSlide(1));

    controls.append(previous, dots, next);
    hero.appendChild(controls);
  }

  // Touch swipe: vertical gestures remain native page scrolling.
  let startX = 0;
  let startY = 0;
  let trackingPointer = false;

  hero.onpointerdown = (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    startX = event.clientX;
    startY = event.clientY;
    trackingPointer = true;
  };

  hero.onpointerup = (event) => {
    if (!trackingPointer) return;
    trackingPointer = false;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      changeHeroSlide(dx < 0 ? 1 : -1);
    }
  };

  hero.onpointercancel = () => {
    trackingPointer = false;
  };

  hero.hidden = false;
}

/* ═══════════ EXPLORE screen (TMDB) ═══════════ */
const exploreState = { mediaType: 'movie', section: 'trending', page: 1, totalPages: 1, loading: false, hasKey: false, genre: '', year: '', sort: 'popular' };
const genreCache = { movie: null, tv: null };

function fillYearSelect(sel, selected) {
  const prev = selected || '';
  sel.innerHTML = '<option value="">All years</option>';
  const current = new Date().getFullYear();
  for (let y = current; y >= 1945; y -= 1) {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = String(y);
    sel.appendChild(opt);
  }
  if (prev) sel.value = prev;
}

async function genreOptions(mediaType) {
  const mt = mediaType === 'tv' ? 'tv' : 'movie';
  if (!genreCache[mt]) {
    try {
      const res = await api.tmdb.genres({ mediaType: mt });
      genreCache[mt] = (res && res.genres) || [];
    } catch {
      genreCache[mt] = [];
    }
  }
  return genreCache[mt];
}

function fillGenreSelect(sel, list, selected) {
  const prev = selected || '';
  sel.innerHTML = '<option value="">All genres</option>';
  for (const g of list) {
    const opt = document.createElement('option');
    opt.value = String(g.id);
    opt.textContent = g.name;
    sel.appendChild(opt);
  }
  if (prev && list.some((g) => String(g.id) === prev)) sel.value = prev;
}

/** Sync the genre dropdown with the media type; resets selection when the id does not exist there. */
async function refreshGenreSelects(selectors, mediaType, current) {
  const list = await genreOptions(mediaType);
  for (const sel of selectors) fillGenreSelect(sel, list, current);
}

function exploreCardNode(item) {
  const card = el('div', 'poster-card explore-card');
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', item.name || 'title');
  const fallback = el('div', 'poster-fallback', (item.name || '?').trim().charAt(0).toUpperCase());
  card.appendChild(fallback);
  if (item.posterUrl) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = item.name || '';
    img.src = item.posterUrl;
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => img.remove();
    img.onload = () => { fallback.hidden = true; };
    card.appendChild(img);
  }
  const meta = el('div', 'poster-meta');
  meta.appendChild(el('div', 'poster-type', item.mediaType === 'tv' ? 'series' : 'movie'));
  meta.appendChild(el('div', null, item.name || 'Untitled'));
  const bits = [];
  if (item.year) bits.push(item.year);
  if (item.rating != null && item.rating > 0) bits.push(`★ ${item.rating}`);
  if (bits.length) meta.appendChild(el('div', 'explore-sub', bits.join('  ·  ')));
  card.appendChild(meta);
  const play = () => explorePlay(item);
  card.addEventListener('click', play);
  card.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(); } });
  return card;
}

function explorePlay(item) {
  searchInput.value = item.name || '';
  $('#search-clear').hidden = !searchInput.value;
  go('search');
  runSearch(true);
}

async function renderExplore(reset = true) {
  if (reset) { exploreState.page = 1; exploreState.totalPages = 1; }
  // Re-check the key every time the screen renders (the user may have just added one in Settings).
  try {
    const s = await api.tmdb.status();
    exploreState.hasKey = !!(s && s.hasKey);
  } catch {
    exploreState.hasKey = false;
  }
  const prompt = $('#explore-key-prompt');
  const controls = $('#explore-controls');
  const grid = $('#explore-grid');
  const status = $('#explore-status');
  const more = $('#explore-more');
  // One-time init of the year dropdown; genres refresh on every mediaType switch (below).
  const yearSel = $('#explore-year');
  if (!yearSel.dataset.filled) { fillYearSelect(yearSel, exploreState.year); yearSel.dataset.filled = '1'; }
  const genreSel = $('#explore-genre');
  if (!genreSel.dataset.filled) {
    await refreshGenreSelects([genreSel], exploreState.mediaType, exploreState.genre);
    genreSel.dataset.filled = '1';
    exploreState.genre = genreSel.value;
  }
  prompt.hidden = exploreState.hasKey;
  controls.hidden = !exploreState.hasKey;
  if (!exploreState.hasKey) {
    grid.innerHTML = '';
    status.hidden = true;
    more.hidden = true;
    return;
  }
  // Filters (genre/year/sort≠popular) switch Explore onto the discover endpoint,
  // which is the only TMDB API that honors them server-side. Empty filters keep the
  // classic Trending sections.
  const discoverActive = !!(exploreState.genre || exploreState.year || exploreState.sort !== 'popular');
  $('#explore-clear-filters').hidden = !discoverActive;
  $$('#explore-section button').forEach((b) => { b.disabled = discoverActive; b.setAttribute('aria-disabled', String(discoverActive)); });
  if (exploreState.loading) return;
  exploreState.loading = true;
  status.hidden = false;
  status.textContent = reset ? 'Loading…' : 'Loading more…';
  try {
    const res = discoverActive
      ? await api.tmdb.discover({ mediaType: exploreState.mediaType, genre: exploreState.genre, year: exploreState.year, sort: exploreState.sort, page: exploreState.page })
      : await api.tmdb.list({ mediaType: exploreState.mediaType, section: exploreState.section, page: exploreState.page });
    exploreState.totalPages = res.totalPages || 1;
    if (reset) grid.innerHTML = '';
    for (const item of res.items || []) grid.appendChild(exploreCardNode(item));
    status.hidden = true;
    more.hidden = exploreState.page >= exploreState.totalPages;
  } catch (err) {
    status.hidden = false;
    status.textContent = '';
    const msg = cleanBridgeError(err);
    const friendly = /fetch failed|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|getaddrinfo|No such host|network/i.test(msg)
      ? 'Couldn’t reach TMDB — check your internet connection, then try again.'
      : msg;
    status.appendChild(el('span', null, friendly));
    const retry = el('button', 'btn btn-ghost explore-retry', 'Try again');
    retry.addEventListener('click', () => renderExplore(true));
    status.appendChild(retry);
    more.hidden = true;
  } finally {
    exploreState.loading = false;
  }
}

$('#explore-key-cta').addEventListener('click', () => go('settings'));
$('#explore-more').addEventListener('click', async () => {
  if (exploreState.loading || exploreState.page >= exploreState.totalPages) return;
  exploreState.page += 1;
  await renderExplore(false);
});
$('#explore-attribution').addEventListener('click', (e) => {
  e.preventDefault();
  api.openExternal('https://www.themoviedb.org');
});
for (const btn of $$('#explore-media button')) {
  btn.addEventListener('click', async () => {
    if (exploreState.mediaType === btn.dataset.mt) return;
    exploreState.mediaType = btn.dataset.mt;
    $$('#explore-media button').forEach((b) => b.classList.toggle('active', b === btn));
    // TMDB keeps separate movie/TV genre taxonomies — refill the dropdown and
    // drop the selection if the id doesn't exist for this type.
    const genreSel = $('#explore-genre');
    await refreshGenreSelects([genreSel], exploreState.mediaType, exploreState.genre);
    exploreState.genre = genreSel.value;
    renderExplore(true);
  });
}
for (const btn of $$('#explore-section button')) {
  btn.addEventListener('click', () => {
    if (exploreState.section === btn.dataset.section) return;
    exploreState.section = btn.dataset.section;
    $$('#explore-section button').forEach((b) => b.classList.toggle('active', b === btn));
    renderExplore(true);
  });
}
$('#explore-genre').addEventListener('change', (e) => { exploreState.genre = e.target.value; renderExplore(true); });
$('#explore-year').addEventListener('change', (e) => { exploreState.year = e.target.value; renderExplore(true); });
$('#explore-sort').addEventListener('change', (e) => { exploreState.sort = e.target.value; renderExplore(true); });
$('#explore-clear-filters').addEventListener('click', () => {
  exploreState.genre = ''; exploreState.year = ''; exploreState.sort = 'popular';
  $('#explore-genre').value = ''; $('#explore-year').value = ''; $('#explore-sort').value = 'popular';
  renderExplore(true);
});

/* ═══════════ SEARCH screen ═══════════ */
function scopeKey() { return 'cinelab.search.scope'; }
function loadScope() {
  try {
    const raw = localStorage.getItem(scopeKey());
    return raw === null ? null : new Set(JSON.parse(raw));
  } catch { return null; }
}
function saveScope(set) {
  try { localStorage.setItem(scopeKey(), JSON.stringify([...set])); } catch { /* ignore */ }
}

async function renderSearchScope() {
  const wrap = $('#search-scope');
  wrap.innerHTML = '';
  const all = state.providers; // full list, for stored-selection bookkeeping only
  if (!all.length) {
    // Bridge offline or zero providers installed — leave an explicit hint
    // instead of an empty bar, and reset the effective selection.
    state.searchProviders = new Set();
    const hint = el('span', 'scope-empty', state.bridgeOk
      ? 'No providers installed yet — install extensions to search.'
      : 'No providers available — the extension bridge is offline.');
    wrap.appendChild(hint);
    if (state.bridgeOk) {
      const cta = el('button', 'chip scope-empty-cta', 'Open extensions');
      cta.onclick = () => go('extensions');
      wrap.appendChild(cta);
    }
    return;
  }
  const names = new Set(all.map((p) => p.internalName));
  let stored = loadScope(); // null = never stored → default to all providers
  if (stored) {
    const pruned = new Set([...stored].filter((n) => names.has(n)));
    if (stored.size > 0 && pruned.size === 0) {
      // Every stored provider is gone (uninstalled/renamed extension) — the
      // stored selection is meaningless, so fall back to all providers on
      // and persist the reset.
      stored = null;
      saveScope(new Set(names));
    } else if (pruned.size !== stored.size) {
      // Some stored names are stale — drop them so the scope stays truthful.
      stored = pruned;
      saveScope(pruned);
    }
  }
  // Adult-hidden providers keep their stored selection but are not offered as chips.
  const shown = visibleProviders();
  if (!shown.length) {
    const hint = el('span', 'scope-empty', 'All providers are hidden by the “Show adult content” setting — enable it in Settings to search them.');
    wrap.appendChild(hint);
    state.searchProviders = new Set();
    return;
  }
  const shownNames = new Set(shown.map((p) => p.internalName));
  const effective = stored ? stored : new Set([...shownNames]);
  state.searchProviders = new Set([...effective].filter((n) => shownNames.has(n)));
  const allOn = shown.length > 0 && shown.every((p) => state.searchProviders.has(p.internalName));
  const allChip = el('button', `chip${allOn ? ' on' : ''}`, 'All providers');
  allChip.onclick = () => {
    const next = new Set(allOn ? [] : shown.map((p) => p.internalName));
    state.searchProviders = next;
    saveScope(next);
    renderSearchScope();
  };
  wrap.appendChild(allChip);
  for (const p of shown) {
    const on = effective.has(p.internalName);
    const chip = el('button', `chip${on ? ' on' : ''}`, p.name);
    chip.title = p.internalName;
    chip.onclick = () => {
      const next = new Set(state.searchProviders);
      if (next.has(p.internalName)) next.delete(p.internalName); else next.add(p.internalName);
      state.searchProviders = next;
      saveScope(next);
      renderSearchScope();
    };
    wrap.appendChild(chip);
  }
}

const searchInput = $('#search-input');
const searchMeta = $('#search-meta');
const resultsGrid = $('#search-results');
const suggestionList = $('#search-suggestions');

/* ═══════════ suggestions while typing — local history first, TMDB if keyed ═══════════ */
let suggestionHasKey = null; // cached tmdb status for this renderer session
let suggestionToken = 0;

async function getSuggestionHasKey() {
  if (suggestionHasKey !== null) return suggestionHasKey;
  try {
    const s = await api.tmdb.status();
    suggestionHasKey = !!(s && s.hasKey);
  } catch {
    suggestionHasKey = false;
  }
  return suggestionHasKey;
}

function hideSuggestions() {
  suggestionToken += 1;
  suggestionList.hidden = true;
  suggestionList.innerHTML = '';
}

async function updateSuggestions() {
  const token = ++suggestionToken;
  const q = searchInput.value.trim();
  if (q.length < 2) { hideSuggestions(); return; }

  let history = [];
  try { history = await api.history.list(); } catch { history = []; }
  if (token !== suggestionToken) return;

  const lower = q.toLowerCase();
  const local = history.filter((x) => String(x).toLowerCase().includes(lower)).slice(0, 5);
  const merged = [...local];
  if (await getSuggestionHasKey()) {
    if (token !== suggestionToken) return;
    try {
      const res = await api.tmdb.search({ query: q });
      const seen = new Set(merged.map((x) => x.toLowerCase()));
      for (const item of (res && res.items) || []) {
        const name = String(item.name || '').trim();
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(name);
        if (merged.length >= 8) break;
      }
    } catch { /* TMDB suggestions are optional — history/local still works */ }
  }
  if (merged.length === 0 && history.length) {
    // Nothing matched and TMDB is absent/unhelpful: offer the recent
    // searches instead of a blank row (matches the Android fallback).
    merged.push(...history.slice(0, 5));
  }
  if (token !== suggestionToken) return;
  if (!merged.length) { suggestionList.hidden = true; suggestionList.innerHTML = ''; return; }

  suggestionList.innerHTML = '';
  for (const text of merged) {
    const row = el('div', 'suggestion-row');
    row.setAttribute('role', 'option');
    row.tabIndex = 0;

    const icon = document.createElement('span');
    icon.className = 'suggestion-icon';
    icon.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="10.8" cy="10.8" r="5.3"/><line x1="14.9" y1="14.9" x2="20" y2="20"/></svg>';
    row.appendChild(icon);
    const label = el('span', 'suggestion-text', text);
    row.appendChild(label);

    const fill = el('button', 'suggestion-fill');
    fill.type = 'button';
    fill.title = 'Fill without searching';
    fill.setAttribute('aria-label', 'Fill without searching');
    fill.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M17 17L7 7"/><path d="M16 8H8v8"/></svg>';
    fill.addEventListener('click', (ev) => {
      ev.stopPropagation();
      searchInput.value = text;
      hideSuggestions();
      $('#search-clear').hidden = false;
      searchInput.focus();
    });
    row.appendChild(fill);

    row.addEventListener('click', () => {
      searchInput.value = text;
      hideSuggestions();
      runSearch(true);
    });
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        searchInput.value = text;
        hideSuggestions();
        runSearch(true);
      }
    });
    suggestionList.appendChild(row);
  }
  suggestionList.hidden = false;
}

function searchSkeleton(count = 10) {
  resultsGrid.innerHTML = '';
  for (let i = 0; i < count; i++) resultsGrid.appendChild(el('div', 'skeleton-card'));
}

const searchMergeTimerMs = 150; // streaming re-merge debounce (Android: combine with ~150 ms)
let searchMergeTimer = null;
function scheduleSearchMerge() {
  clearTimeout(searchMergeTimer);
  searchMergeTimer = setTimeout(() => { searchMergeTimer = null; renderSearchGrid(); }, searchMergeTimerMs);
}
function flushSearchMerge() {
  clearTimeout(searchMergeTimer);
  searchMergeTimer = null;
  renderSearchGrid();
}
function healthRankFn() {
  const healthApi = window.CinelabSourceHealth;
  const h = state.searchHealth;
  if (!healthApi || !h) return undefined;
  return (sources, key) => healthApi.rankSources(sources, key, h.health || {}, h.lastWorking || {});
}

function syncFilterChips() {
  $$('#search-filters .filter-chip').forEach((chip) => {
    chip.setAttribute('aria-pressed', String(chip.getAttribute('data-filter') === state.searchFilter.bucket));
  });
  $('#filter-clear').hidden = !state.searchFilter.bucket && state.searchFilter.year == null;
}

function refreshYearOptions(years) {
  state.searchYears = years;
  const select = $('#filter-year');
  const current = state.searchFilter.year;
  select.innerHTML = '<option value="">All years</option>';
  for (const y of years) {
    const opt = document.createElement('option');
    opt.value = String(y); opt.textContent = String(y);
    select.appendChild(opt);
  }
  if (current != null && years.includes(current)) {
    select.value = String(current);
  } else {
    select.value = '';
    state.searchFilter.year = null;
  }
}

function clearSearchFilters() {
  state.searchFilter = { bucket: null, year: null };
  syncFilterChips();
  refreshYearOptions(state.searchYears || []);
  $('#filter-year').value = '';
  syncFilterChips();
  renderSearchGrid();
}

function showFilterEmptyState(hiddenCount) {
  const wrap = el('div', 'empty-state');
  wrap.appendChild(el('h2', null, 'No matches for these filters'));
  wrap.appendChild(el('p', null, `${hiddenCount} result${hiddenCount === 1 ? '' : 's'} hidden — change or clear the filters to see them.`));
  const clear = el('button', 'btn btn-accent', 'Clear filters');
  clear.onclick = clearSearchFilters;
  wrap.appendChild(clear);
  resultsGrid.appendChild(wrap);
}

/** Android backup import summary (Section 9). */
function showBackupSummary(result) {
  openModal((card, close) => {
    card.appendChild(el('h2', null, 'Backup imported'));
    card.appendChild(el('p', 'modal-sub', result.fileName || ''));
    const rows = [
      ['Library entries added', result.library],
      ['Library entries updated', result.libraryUpdated],
      ['Watch positions restored', result.progress],
      ['Search history entries kept', result.history],
      ['Continue-watching entries unresolved (skipped)', result.unresolvableProgress],
      ['Backup keys ignored (unknown shape)', (result.unknownKeys || 0) + (result.nonStringDatastoreKeys || 0)],
      ['Backup keys skipped (sensitive)', result.sensitiveSkipped],
      ['Settings keys ignored (never imported)', result.settingsKeysIgnored],
      ['Parse errors skipped', result.parseErrors],
    ];
    const list = el('div', 'backup-summary');
    for (const [label, value] of rows) {
      const row = el('div', 'backup-summary-row');
      row.appendChild(el('span', null, label));
      row.appendChild(el('strong', null, String(value ?? 0)));
      list.appendChild(row);
    }
    card.appendChild(list);
    const actions = el('div', 'modal-actions');
    const done = el('button', 'btn btn-accent', 'Done');
    done.onclick = close;
    actions.appendChild(done);
    card.appendChild(actions);
  });
}

function renderSearchGrid() {
  const unifyApi = window.CinelabUnify;
  resultsGrid.innerHTML = '';
  let cards = [];
  try {
    cards = unifyApi ? unifyApi.unify(withoutAdultItems(state.searchRawItems), { query: state.searchQuery, rankSources: healthRankFn() }) : [];
  } catch (err) {
    console.warn('search merge failed', err);
    cards = [];
  }
  const pending = state.searchPending ? state.searchPending.size : 0;
  const final = pending === 0;
  const { bucket, year } = state.searchFilter;
  const visible = cards.filter((card) => passesSearchFilter(card, bucket, year));

  for (const card of visible) resultsGrid.appendChild(unifiedCardNode(card));
  const placeholders = Math.min(pending, 6); // skeleton placeholders while providers resolve
  for (let i = 0; i < placeholders; i += 1) resultsGrid.appendChild(el('div', 'skeleton-card'));

  if (!final) {
    searchMeta.textContent = `Searching… ${state.searchResolved}/${state.searchTargetCount} providers responded`;
    return;
  }

  // All providers finished — "no results" is only allowed from here on.
  const years = [...new Set(cards.map((c) => c.year).filter((y) => y != null))].sort((a, b) => b - a);
  refreshYearOptions(years);
  syncFilterChips();

  if (cards.length === 0) {
    searchMeta.textContent = state.searchErrors > 0 && state.searchErrors >= state.searchTargetCount
      ? 'All providers failed — the bridge may be offline or the extensions broken.'
      : 'No results.';
  } else if (visible.length === 0) {
    searchMeta.textContent = `0 of ${cards.length} result${cards.length === 1 ? '' : 's'} match the filters`;
    showFilterEmptyState(cards.length);
  } else {
    searchMeta.textContent = `${visible.length} result${visible.length === 1 ? '' : 's'} from ${state.searchTargetCount} provider${state.searchTargetCount === 1 ? '' : 's'}${visible.length !== cards.length ? ` · ${cards.length - visible.length} filtered out` : ''}${state.searchErrors ? ` · ${state.searchErrors} failed` : ''}`;
  }
  $('#search-more').hidden = ![...state.searchHasNext.values()].some(Boolean);
}

/**
 * Recent searches under the (blank) search box — Android's history list, parity port:
 * a chip per term, an × to delete the single entry, and a "Clear recent searches"
 * action with an Undo toast (no destructive confirm dialogs, per app convention).
 */
async function renderHistory() {
  const wrap = $('#search-history');
  if (!wrap) return;
  wrap.innerHTML = '';
  let items = [];
  try { items = await api.history.list(); } catch { items = []; }
  if (!items.length) return;
  for (const item of items.slice(0, 12)) {
    const chip = el('span', 'history-chip');
    chip.title = item;
    chip.appendChild(document.createTextNode(item));
    const remove = el('button', null, '×');
    remove.title = 'Remove from history';
    remove.setAttribute('aria-label', `Remove “${item}” from recent searches`);
    remove.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      try { if (api.history.remove) await api.history.remove(item); } catch { /* fall through to re-render */ }
      renderHistory();
    });
    chip.appendChild(remove);
    chip.addEventListener('click', () => { searchInput.value = item; runSearch(true); });
    wrap.appendChild(chip);
  }
  const clearAll = el('button', 'history-clear-all', 'Clear recent searches');
  clearAll.type = 'button';
  clearAll.setAttribute('aria-label', 'Clear all recent searches');
  clearAll.addEventListener('click', async () => {
    let prev = [];
    try { prev = await api.history.list(); } catch { prev = []; }
    try { await api.history.clear(); } catch { /* best effort */ }
    renderHistory();
    toastWithAction('Recent searches cleared.', 'Undo', async () => {
      for (const q of prev.slice().reverse()) { try { await api.history.add(q); } catch { /* best effort restore */ } }
      renderHistory();
    });
  });
  wrap.appendChild(clearAll);
}

let searchSeq = 0; // bumped on every new search so late answers from an old one are dropped

async function runSearch(reset) {
  const query = searchInput.value.trim();
  hideSuggestions();
  $('#search-clear').hidden = !query;
  if (!query) { resultsGrid.innerHTML = ''; searchMeta.textContent = ''; searchMeta.title = ''; $('#search-more').hidden = true; $('#search-history').hidden = false; $('#search-filters').hidden = true; renderHistory(); return; }
  $('#search-history').hidden = true;

  if (reset) {
    searchSeq += 1;
    state.searchQuery = query;
    state.searchPage = 1;
    state.searchRawItems = [];
    state.searchHasNext = new Map();
    state.searchErrors = 0;
    try { state.searchHealth = api.sourceHealth ? await api.sourceHealth.getAll() : null; } catch { state.searchHealth = null; }
    await api.history.add(query);
    $('#search-filters').hidden = false; // filter chips appear only once a search has run
    searchSkeleton();
  }

  const seq = searchSeq;
  let targets = visibleProviders().filter((p) => state.searchProviders.has(p.internalName));
  if (!reset) targets = targets.filter((p) => state.searchHasNext.get(p.internalName));
  if (!targets.length) {
    if (reset) {
      resultsGrid.innerHTML = '';
      searchMeta.title = '';
      searchMeta.textContent = state.providers.length > 0 && visibleProviders().length === 0
        ? 'All providers are hidden by the adult-content setting — enable “Show adult content” in Settings.'
        : (state.providers.length
          ? 'No providers selected — enable some above.'
          : 'No providers available — the bridge is offline or no extensions are installed.');
    }
    $('#search-more').hidden = true;
    return;
  }
  if (reset) state.searchErrors = 0;
  state.searchTargetCount = targets.length;
  state.searchResolved = 0;
  state.searchPending = new Set(targets.map((p) => p.internalName));
  const page = state.searchPage;

  const failedNames = [];
  await runPool(targets, 8, async (provider) => {
    try {
      const res = await withTimeout(api.bridge.search(state.searchQuery, provider.internalName, page), 30000);
      if (seq !== searchSeq) return; // a newer search replaced this one
      const items = ((res && res.items) || []).map((item) => ({ ...item, apiName: provider.internalName }));
      state.searchHasNext.set(provider.internalName, !!(res && res.hasNext));
      state.searchRawItems.push(...items);
    } catch (err) {
      if (seq !== searchSeq) return;
      state.searchErrors += 1;
      failedNames.push(`${provider.name}: ${cleanBridgeError(err)}`);
      state.searchHasNext.set(provider.internalName, false);
      console.warn('search failed for', provider.internalName, err);
    } finally {
      if (seq === searchSeq) {
        state.searchResolved += 1;
        state.searchPending.delete(provider.internalName);
        searchMeta.textContent = `${state.searchResolved}/${state.searchTargetCount} providers responded…`;
        scheduleSearchMerge();
      }
    }
  });
  if (seq !== searchSeq) return;
  // Hovering the status line lists which providers failed and why (kept off the page).
  searchMeta.title = failedNames.length ? failedNames.join('\n') : '';
  flushSearchMerge(); // final render — "no results" and load-more visibility only decided now
}

$('#search-go').addEventListener('click', () => runSearch(true));
$('#search-more').addEventListener('click', async () => {
  state.searchPage += 1;
  await runSearch(false); // per-provider: only providers that reported hasNext are queried
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { hideSuggestions(); runSearch(true); }
  else if (e.key === 'Escape') {
    if (searchInput.value) { searchInput.value = ''; runSearch(true); searchInput.focus(); }
    else { hideSuggestions(); searchInput.blur(); }
  }
});
searchInput.addEventListener('input', debounce(() => {
  const q = searchInput.value.trim();
  $('#search-clear').hidden = !searchInput.value;
  $('#search-history').hidden = !!q;
  if (!q) renderHistory(); // the box was cleared — re-render the chips
  updateSuggestions();
}, 300));
$('#search-clear').addEventListener('click', () => { searchInput.value = ''; runSearch(true); searchInput.focus(); });

$$('#search-filters .filter-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    const bucket = chip.getAttribute('data-filter');
    state.searchFilter.bucket = state.searchFilter.bucket === bucket ? null : bucket;
    syncFilterChips();
    renderSearchGrid();
  });
});
$('#filter-year').addEventListener('change', (e) => {
  state.searchFilter.year = e.target.value ? Number(e.target.value) : null;
  syncFilterChips();
  renderSearchGrid();
});
$('#filter-clear').addEventListener('click', clearSearchFilters);

/* Arrow keys move focus between cards in the results grid. */
resultsGrid.addEventListener('keydown', (e) => {
  const card = e.target.closest && e.target.closest('.poster-card');
  if (!card) return;
  const cards = [...resultsGrid.querySelectorAll('.poster-card')];
  const index = cards.indexOf(card);
  if (index === -1) return;
  let columns = 1;
  try { columns = Math.max(1, getComputedStyle(resultsGrid).gridTemplateColumns.split(' ').filter(Boolean).length); } catch { /* jsdom */ }
  let target = null;
  if (e.key === 'ArrowRight') target = index + 1;
  else if (e.key === 'ArrowLeft') target = index - 1;
  else if (e.key === 'ArrowDown') target = index + columns;
  else if (e.key === 'ArrowUp') target = index - columns;
  if (target !== null && cards[target]) { e.preventDefault(); cards[target].focus(); }
});

/* Global shortcuts: `/` or Ctrl/Cmd+K focuses search, Escape closes modal/suggestions. */
function goAndFocusSearch() {
  navigate('#/search');
  renderRoute(); // sync — guarantees the screen is visible before focusing
  searchInput.focus();
}

document.addEventListener('keydown', (e) => {
  const t = e.target;
  const tag = t && t.tagName;
  const inField = tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable);
  if (!inField && e.key === '/') {
    e.preventDefault();
    goAndFocusSearch();
    return;
  }
  if (!inField && (e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
    e.preventDefault();
    openCommandPalette();
    return;
  }
  if (!inField && (e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'p' || e.key === 'P')) {
    e.preventDefault();
    openCommandPalette();
    return;
  }
  if (e.key === 'Escape' && !inField) {
    const root = $('#modal-root');
    if (root && !root.hidden) { e.preventDefault(); e.stopImmediatePropagation(); closeModal(); }
    else hideSuggestions();
  }
});

/* ═══════════ command palette (Ctrl/Cmd+K or Ctrl/Cmd+Shift+P) ═══════════ */
const PALETTE_ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M6 10v9h12v-9"/>',
  explore: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  library: '<path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z"/>',
  downloads: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 21h16"/>',
  extensions: '<path d="M10 3.5h4a1 1 0 0 1 1 1V6a2 2 0 0 1 2 2h1.5a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H17a2 2 0 0 1-2 2v1.5a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V16a2 2 0 0 0-2-2H6.5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1H8a2 2 0 0 1 2-2V4.5a1 1 0 0 1 1-1z"/>',
  settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>',
  refresh: '<path d="M20 5v6h-6"/><path d="M4 19v-6h6"/><path d="M5.6 9a8 8 0 0 1 13.4-2L20 9M4 13l1-2a8 8 0 0 0 13.4 2"/>',
  chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  motion: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  restore: '<path d="M3 12a9 9 0 1 0 3.2-6.8L4 7"/><path d="M4 3v5h5"/><path d="M12 12h.01"/>',
  bolt: '<path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H12L13 2z"/>',
};
const paletteIcon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PALETTE_ICONS[name] || PALETTE_ICONS.search}</svg>`;

function paletteFuzzy(query, text) {
  const q = String(query).toLowerCase();
  const t = String(text).toLowerCase();
  if (!q) return 1;
  let ti = 0, score = 0, streak = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    if (c === ' ') continue;
    let found = -1;
    for (let j = ti; j < t.length; j++) { if (t[j] === c) { found = j; break; } }
    if (found === -1) return 0;
    streak = found === ti ? streak + 1 : 1;
    score += streak * 2 + ((found === 0 || t[found - 1] === ' ' || t[found - 1] === '-') ? 3 : 0);
    ti = found + 1;
  }
  return score;
}

function buildPaletteCommands() {
  const s = state.settings || {};
  const go = (route) => () => navigate(route);
  return [
    { title: 'Go to Home', hint: 'Navigate', icon: 'home', run: go('#/home') },
    { title: 'Go to Explore', hint: 'Navigate', icon: 'explore', run: go('#/explore') },
    { title: 'Go to Search', hint: '/', icon: 'search', run: go('#/search') },
    { title: 'Go to Library', hint: 'Navigate', icon: 'library', run: go('#/library') },
    { title: 'Go to Downloads', hint: 'Navigate', icon: 'downloads', run: go('#/downloads') },
    { title: 'Go to Extensions', hint: 'Navigate', icon: 'extensions', run: go('#/extensions') },
    { title: 'Go to Settings', hint: 'Navigate', icon: 'settings', run: go('#/settings') },
    { title: 'Focus the search box', hint: '/', icon: 'search', run: () => goAndFocusSearch() },
    { title: s.reduceMotion ? 'Turn animations back on' : 'Reduce motion (disable animations)', hint: 'Accessibility', icon: 'motion',
      run: async () => { await patchSettings({ reduceMotion: !s.reduceMotion }); toast(s.reduceMotion ? 'Animations enabled.' : 'Reduce motion enabled.', 'success'); } },
    { title: s.hardwareAcceleration ? 'Disable hardware acceleration' : 'Enable hardware acceleration', hint: 'Requires restart', icon: 'chip',
      run: async () => { await patchSettings({ hardwareAcceleration: !s.hardwareAcceleration }); toast('Hardware acceleration ' + (s.hardwareAcceleration ? 'disabled' : 'enabled') + ' — restart Cinelab to apply.', 'info'); } },
    { title: 'Check for updates', hint: 'Updates', icon: 'refresh',
      run: async () => {
        toast('Checking for updates…', 'info');
        try {
          const r = await api.checkForUpdates();
          if (r.status === 'current') toast('You are on the latest version.', 'success');
          else if (r.status === 'update-available') toast(`Update available — v${r.version || ''}`.trim(), 'info');
          else if (r.status === 'update-ready') toast(`Update ready to install — v${r.version || ''}`.trim(), 'success');
          else if (r.status === 'not-available') toast('The update feed reports no update available for this build.', 'info');
          else if (r.status === 'skipped') toast(`Skipped v${r.version || ''} — it won’t be announced automatically.`.trim(), 'info');
          else toast(`Update check: ${r.message || r.status || 'unknown result'}`, 'error');
        } catch (err) { toast(`Update check failed: ${(err && err.message) || err}`, 'error'); }
      } },
    { title: 'Reload extensions into the bridge', hint: 'Extensions', icon: 'bolt',
      run: async () => {
        try { await api.plugins.applyToBridge(); toast('Extensions reloaded into the bridge.', 'success'); }
        catch (err) { toast(`Reload failed: ${(err && err.message) || err}`, 'error'); }
      } },
    { title: 'Import Android backup (library, history, progress)', hint: 'Settings', icon: 'restore',
      run: async () => { try { await api.backup.import(); } catch (err) { toast(`Backup import failed: ${(err && err.message) || err}`, 'error'); } } },
  ];
}

function openCommandPalette() {
  if (!$('#modal-root')) return;
  openModal((card) => {
    card.classList.add('palette');
    const box = el('div', 'palette-box');
    const input = el('input', 'palette-input');
    input.type = 'text';
    input.placeholder = 'Type a command or search…';
    input.setAttribute('aria-label', 'Command palette');
    input.autocomplete = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    const list = el('div', 'palette-list');
    list.setAttribute('role', 'listbox');
    const foot = el('div', 'palette-foot');
    foot.innerHTML = '<span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>↵</kbd> run</span><span><kbd>esc</kbd> close</span>';
    box.append(input, list, foot);
    card.appendChild(box);

    const all = buildPaletteCommands();
    let rows = [];
    let active = 0;
    const syncActive = () => {
      [...list.children].forEach((n, i) => n.classList.toggle('active', i === active));
      const node = list.children[active];
      if (node) node.scrollIntoView({ block: 'nearest' });
    };
    const render = () => {
      const q = input.value.trim();
      let items = q
        ? all.map((c) => ({ c, s: paletteFuzzy(q, c.title) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.c)
        : all;
      if (q) {
        items = items.concat([{ title: `Search for “${q}”`, hint: 'Search', icon: 'search',
          run: () => { navigate('#/search'); renderRoute(); searchInput.value = q; $('#search-clear').hidden = false; runSearch(true); } }]);
      }
      rows = items;
      active = 0;
      list.innerHTML = '';
      if (!items.length) { list.appendChild(el('div', 'palette-empty', 'Nothing matches that.')); return; }
      items.forEach((cmd, i) => {
        const row = el('button', `palette-row${i === 0 ? ' active' : ''}`);
        row.type = 'button';
        row.setAttribute('role', 'option');
        const icon = el('span', 'palette-icon');
        icon.innerHTML = paletteIcon(cmd.icon);
        row.appendChild(icon);
        row.appendChild(el('span', 'palette-label', cmd.title));
        if (cmd.hint) row.appendChild(el('span', 'palette-hint', cmd.hint));
        row.addEventListener('mousemove', () => { if (active !== i) { active = i; syncActive(); } });
        row.addEventListener('click', () => { closeModal(); cmd.run(); });
        list.appendChild(row);
      });
    };
    input.addEventListener('input', render);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(rows.length - 1, active + 1); syncActive(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); syncActive(); }
      else if (e.key === 'Enter') { e.preventDefault(); const cmd = rows[active]; if (cmd) { closeModal(); cmd.run(); } }
      else if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); closeModal(); }
    });
    render();
    requestAnimationFrame(() => input.focus());
  });
}

/* ═══════════ DETAIL screen ═══════════ */
const detailScreen = $('#screen-detail');


async function renderDetail(provider, url) {
  $('#screen-detail').hidden = false;
  detailScreen.innerHTML = '<div class="loading-line"><div class="spinner"></div> Loading…</div>';
  if (!provider || !url) { detailScreen.innerHTML = '<div class="loading-line">Missing provider/url.</div>'; return; }

  // Resolve (or adopt) the per-title source session. Every source url of the
  // title maps to the same session, so fallback reloads and back-navigation
  // find it again.
  const unifyApi = window.CinelabUnify;
  const healthApi = window.CinelabSourceHealth;
  let session = state.detailSessions.get(url);
  if (!session) {
    session = { title: '', sources: [{ apiName: provider, url, name: '', year: null, quality: null }], tried: new Set(), pickedSource: null };
    rememberDetailSession(session);
  }

  // Load health + last-working cache; rank sources; auto-load the best one
  // unless the user explicitly picked a source for this title.
  let health = {}; let lastWorking = {};
  try {
    const all = api.sourceHealth ? await api.sourceHealth.getAll() : null;
    health = all?.health || {};
    lastWorking = all?.lastWorking || {};
  } catch { /* health unavailable — fall back to first-seen order */ }
  const cacheKey = unifyApi ? unifyApi.cacheKeyOf(session.title || url) : String(url);
  const ranked = healthApi ? healthApi.rankSources(session.sources, cacheKey, health, lastWorking) : session.sources.slice();
  const picked = session.pickedSource && ranked.some((s) => s.apiName === session.pickedSource)
    ? session.pickedSource
    : null;
  const fallbackPick = session.fallbackTo && ranked.some((s) => s.apiName === session.fallbackTo)
    ? session.fallbackTo
    : null;
  delete session.fallbackTo; // one-shot — never leaks into later renders or sessions
  const forcedName = fallbackPick || picked; // fallback outranks the manual pick (which has just failed)
  const chosen = forcedName ? ranked.find((s) => s.apiName === forcedName) : ranked[0];
  provider = chosen.apiName;
  url = chosen.url;
  state.detailCurrent = { provider, url, cacheKey, session, ranked };

  const startedAt = Date.now();
  let d;
  try {
    d = await api.bridge.load(provider, url);
  } catch (err) {
    try { api.sourceHealth?.record({ provider, ok: false })?.catch(() => {}); } catch { /* health non-fatal */ }
    // Automatic fallback: switch to the next-ranked source for this title.
    // Renders another detail attempt; it returns true when one was started.
    const switched = await fallbackToNextSource(provider, url);
    if (switched) return;
    detailScreen.innerHTML = '';
    const wrap = el('div', 'empty-state');
    wrap.appendChild(el('h2', null, 'Couldn’t load this title'));
    wrap.appendChild(el('p', null, String(err.message || err)));
    const actionsRow = el('div', 'modal-actions');
    const choose = el('button', 'btn btn-accent', 'Choose source');
    choose.onclick = () => openSourcePicker();
    const back = el('button', 'btn btn-ghost', 'Go back');
    back.onclick = () => history.back();
    actionsRow.append(choose, back);
    wrap.appendChild(actionsRow);
    detailScreen.appendChild(wrap);
    return;
  }
  try { api.sourceHealth?.record({ provider, ok: true, loadMs: Date.now() - startedAt })?.catch(() => {}); } catch { /* health non-fatal */ }
  try { api.sourceHealth?.setLastWorking(cacheKey, provider)?.catch(() => {}); } catch { /* health non-fatal */ }
  if (!d) { detailScreen.innerHTML = '<div class="loading-line">No data returned.</div>'; return; }

  const poster = d.posterUrl;
  const backdrop = d.backgroundPosterUrl || d.posterUrl;
  const [posterSrc, backdropSrc] = await Promise.all([
    posterUrl(d),
    posterUrl({ posterUrl: backdrop, posterHeaders: d.posterHeaders }),
  ]);

  detailScreen.innerHTML = '';
  const hero = el('div', 'detail-hero');
  const backdropDiv = el('div', 'detail-backdrop');
  if (backdropSrc) backdropDiv.style.backgroundImage = `url("${backdropSrc.replace(/"/g, '%22')}")`;
  hero.appendChild(backdropDiv);

  const inner = el('div', 'detail-inner');
  if (posterSrc) {
    const img = document.createElement('img');
    img.className = 'detail-poster';
    img.decoding = 'async';
    img.src = posterSrc;
    img.alt = d.name || '';
    inner.appendChild(img);
  }
  const providerName = providerDisplayName(provider);
  const info = el('div', 'detail-info');
  const kicker = el('div', 'detail-kicker');
  if (d.type) kicker.appendChild(el('span', 'badge', String(d.type)));
  kicker.appendChild(el('span', 'badge ghost', providerName));
  info.appendChild(kicker);
  const titleText = (unifyApi && unifyApi.cleanDisplayTitle(d.name)) || d.name || 'Untitled';
  info.appendChild(el('h1', 'detail-title', titleText));

  const meta = el('div', 'detail-meta');
  if (d.year) meta.appendChild(el('span', null, String(d.year)));
  const duration = Number(d.duration);
  const isMovieKind = String(d.kind || d.type || '').toLowerCase().includes('movie');
  if (d.duration && Number.isFinite(duration) && duration > 0 && !(isMovieKind && duration > 600)) {
    meta.appendChild(el('span', null, `${duration} min`));
  }
  if (d.contentRating) meta.appendChild(el('span', null, String(d.contentRating)));
  const scoreValue = Number(d.score);
  if (d.score != null && Number.isFinite(scoreValue) && scoreValue >= 1 && scoreValue <= 10) {
    const score = el('span', 'score-badge');
    score.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 2l2.9 6.3 6.9.7-5.2 4.7 1.5 6.8L12 17.2 5.9 20.5l1.5-6.8L2.2 9l6.9-.7z"/></svg> ${scoreValue.toFixed(1)}`;
    meta.appendChild(score);
  }
  info.appendChild(meta);
  if (d.plot) info.appendChild(el('p', 'detail-plot', htmlToText(d.plot)));
  if (Array.isArray(d.tags) && d.tags.length) {
    const tags = el('div', 'detail-tags');
    for (const tag of d.tags.slice(0, 10)) tags.appendChild(el('span', 'tag', String(tag)));
    info.appendChild(tags);
  }

  const actions = el('div', 'detail-actions');
  const kind = d.kind || 'unknown';
  const isEpisodeBased = kind === 'anime' || kind === 'tvseries';
  const playBtn = el('button', 'btn btn-accent', 'Play');
  playBtn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg> Play';
  playBtn.onclick = () => playDetail(d, provider, url, playBtn);
  actions.appendChild(playBtn);

  const libraryKey = `${provider}:${url}`;
  const libraryBtn = el('button', 'btn btn-ghost', 'Add to library');
  const paintLibraryBtn = (member) => {
    setMembership(libraryKey, member);
    libraryBtn.textContent = member ? 'In library' : 'Add to library';
    libraryBtn.classList.toggle('btn-accent', member);
    libraryBtn.classList.toggle('btn-ghost', !member);
  };
  const syncLibraryBtn = async () => {
    try {
      const list = await api.library.list();
      rememberLibraryList(list);
      const entry = list.find((e) => e.key === libraryKey && !e.hidden);
      paintLibraryBtn(!!entry);
    } catch { /* keep current label */ }
  };
  const cachedDetailMembership = cachedMembership(libraryKey);
  if (cachedDetailMembership !== null) paintLibraryBtn(cachedDetailMembership);
  await syncLibraryBtn();
  libraryBtn.onclick = async () => {
    if (libraryBtn._busy) return;
    libraryBtn._busy = true;
    const target = !(libraryMembership && libraryMembership.get(libraryKey));
    paintLibraryBtn(target);
    try {
      if (!target) {
        await api.library.remove(libraryKey);
        toast('Removed from library');
      } else {
        await api.library.upsert({ key: libraryKey, provider, url, name: d.name, posterUrl: d.posterUrl, posterHeaders: d.posterHeaders || null, type: d.type, hidden: false });
        toast('Added to library', 'success');
      }
    } catch {
      paintLibraryBtn(!target);
      toast('Library unavailable', 'error');
      libraryBtn._busy = false;
      return;
    }
    await syncLibraryBtn();
    libraryBtn._busy = false;
  };
  actions.appendChild(libraryBtn);

  const listsBtn = el('button', 'btn btn-ghost', 'Lists');
  listsBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4.2l2.1 2.6H19a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18z"/><path d="M12.2 12.2v4.4M10 14.4h4.4"/></svg> Lists';
  listsBtn.title = 'Add to a custom list';
  listsBtn.setAttribute('aria-label', 'Add to a custom list');
  listsBtn.onclick = () => openListsModal(provider, url, d);
  actions.appendChild(listsBtn);

  const sourceBtn = el('button', 'btn btn-ghost', 'Source');
  sourceBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.1"/><path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.1-1.1"/></svg> Source';
  sourceBtn.title = `Choose provider — currently ${providerName}`;
  sourceBtn.setAttribute('aria-label', `Choose source, currently ${providerName}`);
  sourceBtn.onclick = () => openSourcePicker();
  actions.appendChild(sourceBtn);

  const downloadBtn = el('button', 'btn btn-ghost', 'Download');
  downloadBtn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M12 4.5v10M8.4 11.1 12 14.7 15.6 11.1M4.8 15v2.6a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2V15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  downloadBtn.title = 'Download a stream';
  downloadBtn.onclick = () => downloadDetail(d, provider, url, downloadBtn);
  actions.appendChild(downloadBtn);
  info.appendChild(actions);
  inner.appendChild(info);
  hero.appendChild(inner);
  detailScreen.appendChild(hero);

  const bodyWrap = el('div', 'detail-body');

  // ── episodes ──────────────────────────────────────────────────────────────
  if (isEpisodeBased) {
    const epSection = el('div', 'detail-section');
    const epTitle = el('div', 'detail-section-title');
    epTitle.appendChild(el('span', null, 'Episodes'));
    const downloadAllBtn = el('button', 'btn btn-ghost btn-small', 'Download all');
    downloadAllBtn.type = 'button';
    downloadAllBtn.title = 'Queue every episode for download';
    downloadAllBtn.addEventListener('click', () => downloadAllEpisodes(downloadAllBtn, d, provider, url, flattenEpisodes(d)));
    epTitle.appendChild(downloadAllBtn);
    epSection.appendChild(epTitle);
    renderEpisodeSection(epSection, d, provider, url);
    bodyWrap.appendChild(epSection);
  }

  // ── cast ─────────────────────────────────────────────────────────────────
  const actors = Array.isArray(d.actors) ? d.actors : [];
  if (actors.length) {
    const sec = el('div', 'detail-section');
    sec.appendChild(el('div', 'detail-section-title', 'Cast'));
    const row = el('div', 'actor-row');
    for (const a of actors.slice(0, 24)) {
      const node = el('div', 'actor');
      if (a.image) {
        const img = document.createElement('img');
        img.src = a.image; img.alt = a.name || ''; img.loading = 'lazy'; img.decoding = 'async';
        img.onerror = () => { img.replaceWith(actorFallback(a.name)); };
        node.appendChild(img);
      } else {
        node.appendChild(actorFallback(a.name));
      }
      node.appendChild(el('span', null, a.name || 'Unknown'));
      row.appendChild(node);
    }
    sec.appendChild(row);
    bodyWrap.appendChild(sec);
  }

  // ── recommendations ───────────────────────────────────────────────────────
  const recs = withoutAdultItems(Array.isArray(d.recommendations) ? d.recommendations : [])
    .filter((item) => sharesWordWithTitle(item && item.name, d.name));
  if (recs.length) {
    const sec = el('div', 'detail-section');
    sec.appendChild(el('div', 'detail-section-title', 'More like this'));
    const strip = el('div', 'posters');
    for (const item of recs.slice(0, 20)) strip.appendChild(posterCardNode(item, provider));
    sec.appendChild(strip);
    bodyWrap.appendChild(sec);
  }

  detailScreen.appendChild(bodyWrap);
}

function actorFallback(name) {
  return el('div', 'actor-fallback', (name || '?').trim().charAt(0).toUpperCase());
}

function flattenEpisodes(d) {
  const episodes = d.episodes || {};
  const groups = [];
  for (const [status, list] of Object.entries(episodes)) {
    if (Array.isArray(list) && list.length) groups.push({ status, episodes: list });
  }
  for (const group of groups) {
    group.episodes = [...group.episodes].sort((a, b) =>
      ((a.season ?? 1) - (b.season ?? 1)) || ((a.episode ?? 0) - (b.episode ?? 0)));
    group.seasons = [...new Set(group.episodes.map((e) => e.season ?? 1))].sort((a, b) => a - b);
  }
  return groups;
}

function episodeProgressKey(provider, url, ep) {
  return `${provider}:${url}::${ep.season ?? 1}::${ep.episode ?? 0}`;
}

function renderEpisodeSection(container, d, provider, url) {
  const groups = flattenEpisodes(d);
  if (!groups.length) {
    container.appendChild(el('div', 'loading-line', 'No episodes listed.'));
    return;
  }
  let activeGroup = 0;
  let activeSeason = groups[0].seasons[groups[0].seasons.length - 1];

  const tabs = el('div', 'episode-tabs');
  const seasonRow = el('div', 'season-row');
  seasonRow.appendChild(el('label', null, 'Season'));
  const seasonSelect = document.createElement('select');
  seasonSelect.className = 'select';
  seasonRow.appendChild(seasonSelect);
  const grid = el('div', 'episode-grid');
  container.append(tabs, seasonRow, grid);

  const showGroup = async (index) => {
    activeGroup = index;
    $$('.episode-tab', tabs).forEach((t, i) => t.classList.toggle('active', i === index));
    const group = groups[index];
    activeSeason = group.seasons[group.seasons.length - 1];
    seasonSelect.innerHTML = '';
    for (const season of group.seasons) {
      const opt = document.createElement('option');
      opt.value = String(season);
      opt.textContent = `Season ${season}`;
      seasonSelect.appendChild(opt);
    }
    seasonSelect.value = String(activeSeason);
    await showSeason(group, activeSeason);
  };

  const showSeason = async (group, season) => {
    grid.innerHTML = '';
    const list = group.episodes.filter((e) => (e.season ?? 1) === Number(season));
    for (const ep of list) {
      const btn = el('button', 'episode-btn', ep.episode != null ? String(ep.episode) : '–');
      btn.title = ep.name || `Episode ${ep.episode ?? ''}`;
      api.progress.get(episodeProgressKey(provider, url, ep)).then((p) => {
        if (p && p.positionMs > 30000) btn.classList.add('watched');
      });
      btn.onclick = () => playEpisode(provider, url, d, ep, btn);
      grid.appendChild(btn);
    }
  };

  if (groups.length > 1) {
    groups.forEach((group, i) => {
      const tab = el('button', 'episode-tab', group.status === 'None' ? 'Episodes' : group.status);
      tab.onclick = () => showGroup(i);
      tabs.appendChild(tab);
    });
  } else {
    tabs.hidden = true;
  }
  seasonSelect.onchange = () => showSeason(groups[activeGroup], seasonSelect.value);
  showGroup(0);
}

/** Queue every listed episode for download — resolves links one episode at a time,
 *  preferring non-HLS links (the downloader can't fetch .m3u8 playlists), skipping
 *  episodes that fail to resolve. */
async function downloadAllEpisodes(button, d, provider, url, groups) {
  const all = groups.flatMap((g) => g.episodes);
  if (!all.length) { toast('No episodes to download.', 'info'); return; }
  const ok = await confirmModal(
    'Download all episodes',
    `Queue all ${all.length} episode${all.length === 1 ? '' : 's'} for download? Links are resolved one episode at a time; episodes that fail are skipped.`,
    'Download all',
    true,
  );
  if (!ok) return;
  const label = d.name || 'Episode';
  button.disabled = true;
  let queued = 0;
  let failed = 0;
  for (let i = 0; i < all.length; i += 1) {
    const ep = all[i];
    button.textContent = `Queuing ${i + 1}/${all.length}…`;
    try {
      const res = await api.bridge.loadLinks(provider, ep.data, ep.episode != null ? String(ep.episode) : null);
      const ffmpegOk = await ffmpegAvailableNow();
      const pool = downloadCandidateLinks((res && res.links) || [], ffmpegOk);
      if (!pool.length) { failed += 1; continue; }
      const link = bestLink(pool, state.settings?.defaultQuality);
      const remux = !!(link.isM3u8 || link.isDash);
      await api.downloads.enqueue({
        url: link.url,
        name: sanitizeName(`${label} ${episodeSummary(ep)}${remux ? '.mp4' : extFromUrl(link.url)}`),
        headers: playerHeaders(link),
        referer: link.referer || undefined,
        proxyBase: null,
        provider,
        ffmpeg: remux || undefined,
      });
      queued += 1;
    } catch {
      failed += 1;
    }
  }
  button.disabled = false;
  button.textContent = 'Download all';
  toast(
    failed ? `Queued ${queued} episode${queued === 1 ? '' : 's'} · ${failed} failed to resolve` : `Queued all ${queued} episodes`,
    failed ? 'info' : 'success',
  );
}

function episodeSummary(ep) {
  const season = ep?.season ?? 1;
  const number = ep?.episode ?? 0;
  return `S${String(season).padStart(2, '0')}E${String(number).padStart(2, '0')}`;
}

/* ═══════════ playback ═══════════ */
/** One-shot position hand-off across a fatal-error source switch. Consumed by the next attachSource call. */
let pendingFallbackResumeMs = null;
/** Providers attempted (and failed) during the most recent in-player fatal fallback — for the exhaustion toast. */
let lastRedirectFailures = [];
/** One-shot flag: the next openPlayer was started by the autoplay-next-episode chain (no pre-roll). */
let autoplayNextPending = false;
/** One-shot flag: the next openPlayer was started by the Retry action after exhaustion (no pre-roll). */
let retryPending = false;
/** Active pre-roll intro session (null when idle) + a deferred main-play flag when resolution outlasts the intro. */
let prerollSession = null;
let pendingMainPlayAfterPreroll = false;

const player = {
  hls: null,
  dash: null,
  activeSubtitle: null, // { url, headers, lang } — re-attached after every stream rebuild
  subtitleOffsetSec: 0, // user delay/advance nudge (+ = later); reset per playback session
  sources: [],
  provider: null,
  detailUrl: null,
  data: null,
  episode: null,
  episodeList: [],
  entry: null,              // detail card the user opened (carries year/type for Trakt resolution)
  links: [],
  subtitles: [],
  current: null,
  title: '',
  progressKey: null,
  skipMetadataHandler: null, // armed loadedmetadata listener for skip segments — removed on close/switch
  transcode: null,          // { offsetSec, durationSec } while the ffmpeg sidecar generates the stream
  audioTracks: [],          // audio streams from the last probe (for the dual-audio picker)
  audioIndex: 0,            // chosen audio stream (0-based, -map 0:a:N)
  reEncodeVideo: false,     // probe said video codec is undecodable — ffmpeg re-encodes to h264
  lastProbe: null,          // most recent ffprobe result for the current link (session)
  transcodeAutoTried: false, // watchdog already restarted this source via transcode once
  transcodeAvailable: false, // sidecar presence learned at attach time — the seek fallback depends on it
  lastSeekAt: 0,             // when the last seek restart was issued (drives the error-path toast)
  seekRecoveryUsed: false,   // one same-source recovery per source after a seek restart fails (never hop providers)
  seekErrorToastShown: false, // the "Seek failed" toast shows at most once per seek operation (storm guard)
  lastTranscodeFail: null,    // { tail, at } — ffmpeg died before its first byte (from main); included in the toast
  hideTimer: null,
  lastSave: 0,
  inLibrary: false,
  skipSegments: [],
  skippedSkipSegments: new Set(),
  activeSkipSegment: null,
  pipHold: false,          // true while the overlay is closed but a PiP window keeps the media alive
  autoplayNext: false,     // true for this session when started by the autoplay-next-episode chain
  retryAttach: false,      // true for this session when started by the Retry action after exhaustion
};
const video = $('#player-video');
video.addEventListener('error', () => {
  // Fatal error on the native engine. HLS/DASH engines surface their own
  // fatal errors through their libraries; this is the catch-all.
  if (player.hls || player.dash) return;
  // The overlay can be closed (settings, PiP-less teardown) while this <video>
  // still exists. An error in that state must never toast, re-attach or hop —
  // the ghost-restart loop that kept firing on the settings screen.
  const overlayHidden = $('#player-overlay').hidden && !(typeof pipActiveNow === 'function' && pipActiveNow());
  if (overlayHidden) return;
  // An error right after a seek restart is (almost always) the seek, not the source.
  // Re-attach the SAME source at the clicked spot once — source-hopping after a seek
  // is what exhausted the provider list and closed the player.
  const seekRecent = player.lastSeekAt && Date.now() - player.lastSeekAt < 90000;
  if (seekRecent) {
    if (!player.seekErrorToastShown) {
      player.seekErrorToastShown = true;
      const fail = player.lastTranscodeFail && Date.now() - player.lastTranscodeFail.at < 8000 ? player.lastTranscodeFail : null;
      const detail = fail && fail.tail ? (fail.tail.split(/\r?\n/).filter(Boolean).slice(-1)[0] || '').trim() : '';
      toast(detail ? `Seek failed on this source — reconnecting. (${detail.slice(0, 180)})` : 'Seek failed on this source — reconnecting.', 'error', 6000);
    }
    if (!player.seekRecoveryUsed) {
      player.seekRecoveryUsed = true;
      pendingFallbackResumeMs = Math.max(1000, Math.floor(absoluteCurrentSec() * 1000));
      const link = player.current;
      if (link) {
        attachSource(link).catch(() => handleFatalPlayback());
        return;
      }
    }
  }
  handleFatalPlayback();
});

/* ── buffering spinner + stall watchdog ──────────────────────────────────
   The spinner shows whenever playback wants data that has not arrived yet
   (first load, buffer dip, source swap, transcode restart) and hides the
   moment a frame is playing. The stall watchdog catches the case where no
   frame EVER arrives (black screen, dead stream) and hands off to the
   source-redirect path instead of leaving the user staring at black. */
const playerLoadingEl = $('#player-loading');
let stallWatchdog = null;
let stallWarnTimer = null;
function setPlayerLoading(on) {
  if (playerLoadingEl) playerLoadingEl.hidden = !on;
}
function armStallWatchdog(options = {}) {
  clearStallWatchdog();
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 30000;
  const onTimeout = typeof options.onTimeout === 'function' ? options.onTimeout : handleFatalPlayback;
  if (Number.isFinite(options.warnAtMs) && options.warnMessage) {
    stallWarnTimer = setTimeout(() => { toast(options.warnMessage, 'info', 6000); }, options.warnAtMs);
    if (stallWarnTimer && typeof stallWarnTimer.unref === 'function') stallWarnTimer.unref();
  }
  stallWatchdog = setTimeout(() => {
    if ($('#player-overlay').hidden || video.ended || video.paused) return;
    if (video.readyState < 2) onTimeout();
  }, timeoutMs);
  // In Node-backed timer implementations (jsdom tests) a long seek budget would keep the
  // process alive after the run; unref it there. Electron's renderer timer is a number —
  // the guard is a no-op there.
  if (stallWatchdog && typeof stallWatchdog.unref === 'function') stallWatchdog.unref();
}
function clearStallWatchdog() {
  if (stallWarnTimer) { clearTimeout(stallWarnTimer); stallWarnTimer = null; }
  if (stallWatchdog) { clearTimeout(stallWatchdog); stallWatchdog = null; }
}
video.addEventListener('play', () => { setPlayerLoading(true); armStallWatchdog(); });
video.addEventListener('playing', () => { setPlayerLoading(false); clearStallWatchdog(); });
video.addEventListener('canplay', () => setPlayerLoading(false));
video.addEventListener('waiting', () => setPlayerLoading(true));
video.addEventListener('stalled', () => setPlayerLoading(true));
video.addEventListener('seeking', () => { setPlayerLoading(true); setPlayIcon(!video.paused); });
video.addEventListener('seeked', () => { if (!video.paused && video.readyState >= 2) setPlayerLoading(false); });
video.addEventListener('pause', () => { setPlayerLoading(false); clearStallWatchdog(); });
video.addEventListener('ended', () => { setPlayerLoading(false); clearStallWatchdog(); });

/* ── ffmpeg transcode sidecar ───────────────────────────────────────────
 * Chromium cannot demux MKV/AVI/TS containers and cannot decode AC3/E-AC3/DTS
 * audio — BDIX sources are exactly that, and the symptom is a silent picture
 * (or a black 0:00/0:00 for direct MKV). The installer carries a static
 * ffmpeg (package-time, like the bridge); streams it must handle are served
 * as fragmented MP4 with AAC audio by the loopback proxy, with `-ss` offsets
 * for seeking. Everything below is inert when the sidecar is missing. */
let transcodeAvailability = null; // null = not asked yet
async function transcodeAvailable() {
  if (transcodeAvailability !== null) return transcodeAvailability;
  try {
    transcodeAvailability = typeof api.transcodeAvailable === 'function' ? !!(await api.transcodeAvailable()) : false;
  } catch {
    transcodeAvailability = false;
  }
  return transcodeAvailability;
}
const probeCache = new Map();
async function probeLink(link) {
  const key = link && link.url;
  if (!key) return null;
  if (probeCache.has(key)) return probeCache.get(key);
  let result = null;
  try {
    const res = await api.transcodeProbe(link.url, playerHeaders(link));
    result = res && !res.error ? res : null;
  } catch { result = null; }
  probeCache.set(key, result);
  return result;
}
const UNSUPPORTED_CONTAINER_RE = /\.(mkv|avi|wmv|flv|asf|mpg|mpeg|ts|m2ts|mts|vob|3gp|ogm|divx)(\?|#|$)/i;

/**
 * Press Play must not wait on a remote ffprobe (it used to block the start of EVERY video for
 * as long as the probe took, up to 20 s). Streams whose container Chromium cannot play need the
 * duration for the seek bar, so they get a longer budget; adaptive streams are not probed at
 * all; everything else gets 4 s. A probe that is still running keeps filling the cache, and the
 * silent-audio watchdog still switches to the transcoder if the sound turns out to be missing.
 */
const SKIP_PROBE_RE = /\.(m3u8|mpd|webm)(\?|#|$)/i;
async function probeWithBudget(link) {
  const url = link && link.url;
  if (!url || SKIP_PROBE_RE.test(url)) return null;
  const budgetMs = UNSUPPORTED_CONTAINER_RE.test(url) ? 10000 : 4000;
  let timer;
  const budget = new Promise((resolve) => { timer = setTimeout(() => resolve(null), budgetMs); });
  try { return await Promise.race([probeLink(link), budget]); } finally { clearTimeout(timer); }
}
const UNSUPPORTED_AUDIO_RE = /^(ac-?3|e-?a?c-?3|eac3|dts|dca|truehd|mlp|wma)/i;
/** Video Chromium cannot decode — re-encode through libx264 instead of copying. */
const REENCODE_VIDEO_RE = /^(hevc|h265|mpeg4|vc1|wmv3|msmpeg4v3|msvideo1|h263|ffv1|prores)/i;
function pickPlaybackMode(url, probe) {
  if (UNSUPPORTED_CONTAINER_RE.test(String(url || ''))) return 'transcode';
  const audio = probe && probe.audioCodec ? String(probe.audioCodec) : '';
  if (audio && UNSUPPORTED_AUDIO_RE.test(audio)) return 'transcode';
  const videoCodec = probe && probe.videoCodec ? String(probe.videoCodec) : '';
  if (videoCodec && REENCODE_VIDEO_RE.test(videoCodec)) return 'transcode';
  return 'legacy';
}
window.CinelabTranscode = { pickPlaybackMode };

/** Effective timeline helpers — a transcode restart makes video.currentTime relative to the offset. */
function transcodeOffsetSec() { return player.transcode && Number.isFinite(player.transcode.offsetSec) ? player.transcode.offsetSec : 0; }
function absoluteCurrentSec() { return (Number.isFinite(video.currentTime) ? video.currentTime : 0) + transcodeOffsetSec(); }
function absoluteDurationSec() {
  if (player.transcode) {
    const d = player.transcode.durationSec;
    return Number.isFinite(d) && d > 0 ? d : NaN;
  }
  return Number.isFinite(video.duration) ? video.duration : NaN;
}
/**
 * Seeks on native playback are ALWAYS handed to the ffmpeg sidecar when it is
 * available. Chromium's `currentTime` is not trustworthy on this app's origins:
 * no-Range hosts silently drop it (video appears to reset to 00:00), and even
 * "seekable-looking" responses vary by origin. The sidecar honors `-ss` — instant
 * input seeking on 206 hosts, decode-and-discard elsewhere (verified end-to-end:
 * first byte ~11 s for a 3-minute offset on a 1080p MKV, zero parse errors).
 * Only when the sidecar is missing do we fall back to currentTime.
 */
function seekToAbsolute(absSec) {
  const dur = absoluteDurationSec();
  // Live / unparsed streams have no timeline. Every restart of the ffmpeg sidecar
  // on such a source spawns a doomed process (`-ss` on a non-seekable input), and the
  // error handler used to re-attach + toast in a loop — one toast per failed attempt,
  // including while the player overlay was closed. Refuse the seek up front.
  if (!(Number.isFinite(dur) && dur > 0)) {
    toast('Seeking is unavailable — no duration detected for this stream.', 'info', 2600);
    return;
  }
  let t = Math.max(0, Number(absSec) || 0);
  t = Math.min(dur, t);
  if (player.transcode) { restartTranscodeAt(t, { userSeek: true }); return; }
  if (player.transcodeAvailable && player.current) { restartTranscodeAt(t, { userSeek: true }); return; }
  video.currentTime = t;
}

async function restartTranscodeAt(absSec, opts = {}) {
  const link = player.current;
  if (!link) return;
  const offset = Math.max(0, Math.floor(Number(absSec) || 0));
  const userSeek = !!opts.userSeek;
  setPlayerLoading(true);
  if (offset > 0) {
    // A seek restart on a non-Range origin re-decodes from the start — the first frame can be
    // minutes away, and the source is not dead. The 30 s fatal path (source hop → back to 0:00)
    // is exactly what killed every seek on this path, so seeks get their own long, non-fatal
    // budget plus an honest heads-up toast instead.
    armStallWatchdog({
      timeoutMs: 45 * 60 * 1000,
      warnAtMs: 20000,
      warnMessage: 'Still seeking — this source can’t fast-seek, so the position arrives once the stream reaches it (this can take a while).',
      onTimeout: () => {
        setPlayerLoading(false);
        toast('Seeking gave up on this source. The stream may resume shortly.', 'error', 6000);
      },
    });
  } else {
    armStallWatchdog();
  }
  let url = null;
  try { url = await api.transcodeUrl(link.url, playerHeaders(link), offset, { audioIndex: player.audioIndex || 0, reEncodeVideo: player.reEncodeVideo }); }
  catch (err) { setPlayerLoading(false); clearStallWatchdog(); toast(`Audio transcoder unavailable: ${err && err.message ? err.message : err}`, 'error', 5000); return; }
  const wasPaused = video.paused;
  if (player.hls) { player.hls.destroy(); player.hls = null; }
  if (player.dash) { try { player.dash.destroy(); } catch { /* ignore */ } player.dash = null; }
  removeSubtitleTracks();
  const probed = player.lastProbe && Number.isFinite(player.lastProbe.durationSec) ? player.lastProbe.durationSec : null;
  const keep = player.transcode && Number.isFinite(player.transcode.durationSec) ? player.transcode.durationSec : null;
  player.transcode = { offsetSec: offset, durationSec: probed || keep || null, url };
  // Only a user-initiated seek re-arms the seek-error window and the once-per-seek
  // toast. Error-recovery restarts and same-position restarts must NOT — those
  // are exactly what kept re-toasting and re-entering the recovery loop.
  if (userSeek && offset > 0) { player.lastSeekAt = Date.now(); player.seekErrorToastShown = false; }
  applyMediaCrossOrigin(url);
  renderAudioTrackButton();
  video.removeAttribute('src');
  video.load();
  video.src = url;
  $('#pc-engine').textContent = 'ffmpeg';
  silenceWatchReset();
  ensureAudioProbe().catch(() => { /* analyser optional */ });
  renderPlayerSources();
  syncSubtitleTracks(); // restartTranscodeAt wiped tracks — restore the user's subtitle
  if (wasPaused) { setPlayerLoading(false); setPlayIcon(false); return; } // user had paused — arm the new position but don't force play
  startMainPlaybackOrDefer(); // defers behind an active pre-roll intro
}

function audioTrackLabel(track, i) {
  const lang = track && track.language ? String(track.language).toUpperCase() : `Track ${i + 1}`;
  return track && track.title ? `${lang} — ${track.title}` : lang;
}
function hideAudioMenu() {
  const m = $('#pc-audio-menu');
  if (m) m.hidden = true;
}
function renderAudioTrackButton() {
  const btn = $('#pc-audio');
  const mark = $('#pc-audio-mark');
  if (!btn || !mark) return;
  const tracks = Array.isArray(player.audioTracks) ? player.audioTracks : [];
  const current = tracks[player.audioIndex] || tracks[0] || null;
  mark.textContent = current && current.language ? String(current.language).slice(0, 3).toUpperCase() : 'AA';
  // Track selection only exists on the ffmpeg sidecar path (native playback decodes what it decodes).
  btn.hidden = !(player.transcode && tracks.length > 1);
  if (btn.hidden) hideAudioMenu();
}
function toggleAudioMenu() {
  const m = $('#pc-audio-menu');
  if (!m) return;
  if (!m.hidden) { hideAudioMenu(); return; }
  m.innerHTML = '';
  const tracks = Array.isArray(player.audioTracks) ? player.audioTracks : [];
  tracks.forEach((t, i) => {
    const item = el('button', `pc-audio-item${i === player.audioIndex ? ' on' : ''}`);
    item.type = 'button';
    item.appendChild(el('strong', null, audioTrackLabel(t, i)));
    item.appendChild(el('small', null, String(t.codec || 'audio').toUpperCase()));
    item.addEventListener('click', () => {
      hideAudioMenu();
      if (i === player.audioIndex) return;
      player.audioIndex = i;
      renderAudioTrackButton();
      restartTranscodeAt(absoluteCurrentSec());
      toast(`Audio: ${audioTrackLabel(t, i)}`, 'info', 2500);
    });
    m.appendChild(item);
  });
  m.hidden = false;
}
function playerHeaders(link) {
  const headers = Object.assign({}, link.headers || {});
  const hasReferer = Object.keys(headers).some((k) => k.toLowerCase() === 'referer');
  if (link.referer && !hasReferer) headers['Referer'] = link.referer;
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'user-agent')) {
    headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
  }
  return headers;
}

function bestLink(links, preference) {
  if (!Array.isArray(links) || !links.length) return null;
  const score = (l) => (Number.isFinite(l.quality) ? l.quality : 0);
  const sorted = [...links].sort((a, b) => score(b) - score(a));
  if (preference === 'lowest') return sorted[sorted.length - 1];
  return sorted[0]; // auto / highest
}

async function playDetail(d, provider, url, button) {
  const kind = d.kind || 'unknown';
  if (kind === 'anime' || kind === 'tvseries') {
    const groups = flattenEpisodes(d);
    const all = groups.flatMap((g) => g.episodes);
    if (!all.length) { toast('No episodes listed for this title.', 'error'); return; }
    const saved = await api.progress.get(`${provider}:${url}`);
    let target = null;
    for (const ep of all) {
      const p = await api.progress.get(episodeProgressKey(provider, url, ep));
      if (p && p.positionMs > 30000 && (!p.durationMs || p.positionMs / p.durationMs < 0.95)) { target = ep; break; }
    }
    if (!target && saved && saved.recentEpisodeData) {
      target = all.find((e) => e.data === saved.recentEpisodeData) || all[0];
    }
    if (!target) target = all[0];
    await playEpisode(provider, url, d, target, button);
    return;
  }
  const data = kind === 'torrent' ? (d.magnet || d.torrent) : d.dataUrl;
  if (!data) { toast('This title has no playable data yet.', 'error'); return; }
  await startPlayback({ provider, detailUrl: url, data, episode: null, title: d.name, subtitle: d.type || '', entry: d, button });
}

async function playEpisode(provider, url, d, ep, button) {
  const groups = flattenEpisodes(d);
  const flat = groups.flatMap((g) => g.episodes);
  await startPlayback({
    provider, detailUrl: url, data: ep.data, episode: ep,
    title: d.name || 'Episode', subtitle: `${episodeSummary(ep)}${ep.name ? ` · ${ep.name}` : ''}`,
    entry: d, button, episodeList: flat,
  });
}

async function startPlayback({ provider, detailUrl, data, episode, title, subtitle, entry, button, episodeList, retry = false }) {
  if (button) { button.disabled = true; }
  const dismissResolving = toastLoading('Resolving stream…');
  let session = state.detailSessions.get(detailUrl) || null;
  if (!session) {
    const siblings = entry && Array.isArray(entry._sources) && entry._sources.length ? entry._sources.slice() : null;
    const sources = siblings || [{ apiName: provider, url: detailUrl, name: title || '', quality: null }];
    session = { title: title || '', sources, tried: new Set(), pickedSource: null };
    rememberDetailSession(session);
  }
  const noteFailureAndSwitch = async (failedProvider, reason) => {
    try { api.sourceHealth?.record({ provider: failedProvider, ok: false })?.catch(() => {}); } catch { /* health non-fatal */ }
    if (session) {
      session.failures = session.failures || [];
      session.failures.push({ provider: failedProvider, error: cleanBridgeError(reason || 'no playable streams') });
    }
    if (!session) return false;
    return fallbackToNextSource(failedProvider, detailUrl);
  };
  // Terminal failure UI: name every provider that was tried (with its error) and offer an in-place Retry.
  const showExhausted = (lastReason) => {
    const failures = (session && Array.isArray(session.failures) && session.failures.length)
      ? session.failures
      : [{ provider, error: String((lastReason && lastReason.message) || lastReason || 'no playable streams') }];
    const detail = failures.map((f) => `${f.provider}${f.error ? ` — ${f.error}` : ''}`).join('; ');
    toastWithAction(`No playable streams found. Tried: ${detail}`, 'Retry', () => {
      if (session) { session.tried = new Set(); session.failures = []; session.pickedSource = null; }
      return startPlayback({ provider, detailUrl, data, episode, title, subtitle, entry, button, episodeList, retry: true });
    }, 15000, 'Retry started');
  };
  try {
    const res = await api.bridge.loadLinks(provider, data, episode && episode.episode != null ? String(episode.episode) : null);
    const links = (res && res.links) || [];
    const subtitles = (res && res.subtitles) || [];
    if (!links.length) {
      if (await noteFailureAndSwitch(provider, 'no playable streams')) return;
      showExhausted('no playable streams');
      return;
    }
    if (retry) retryPending = true; // consumed synchronously by the openPlayer call below — no pre-roll on retry
    openPlayer({ provider, detailUrl, data, episode, title, subtitle, entry, links, subtitles, episodeList, sources: session ? session.sources : null });
  } catch (err) {
    if (await noteFailureAndSwitch(provider, err)) return;
    showExhausted(err);
  } finally {
    dismissResolving();
    if (button) button.disabled = false;
  }
}

/**
 * Fatal playback failure handler. Records the failed provider and switches the
 * whole detail screen to the next-ranked source for this title (Android's
 * fallback is at the details level; link resolution happens per provider).
 * Fires at most once per player session; a manual source pick earlier in the
 * attempt does not protect a failing source — it counts as tried too.
 */
/**
 * Clean, de-duplicated display names for the providers that failed during the
 * current fatal handler — never raw IPC errors or URLs.
 */
function exhaustionSourceNames(failedProvider) {
  const names = [...new Set((lastRedirectFailures.length ? lastRedirectFailures : [failedProvider]).map(providerDisplayName))];
  return names.join(', ');
}

/**
 * Automatic redirect to a better/working source, staying inside the player.
 * Walks EVERY untried ranked candidate in order (same machinery as the manual
 * "Switch provider" panel) until one succeeds or none remains. Each failing
 * candidate is marked tried and recorded as unhealthy before the next one is
 * attempted, so a dead source is never re-picked in this pass. Returns true
 * when a redirect started; the caller falls back to the detail-screen path
 * when this returns false. The one-shot resume hand-off survives failed
 * attempts and is cleared the moment the outcome is known, so it can never
 * leak into an unrelated play.
 */
async function tryRedirectToBetterSource(failedProvider, detailUrl, resumeMs) {
  lastRedirectFailures = [failedProvider];
  // One-shot; 0 → attachSource uses normal resume rules. attachSource clears it on
  // consumption; we re-set it before every attempt and clear it on exhaustion.
  const resumeHintMs = Number.isFinite(resumeMs) && resumeMs > 20000 ? resumeMs : 0;
  pendingFallbackResumeMs = resumeHintMs;
  let session = state.detailSessions.get(detailUrl) || null;
  if (!session || !Array.isArray(session.sources) || session.sources.length < 2) {
    // Shelf/library plays may not have a session — synthesize one from the sources the card carried.
    const siblings = player.sources && player.sources.length
      ? player.sources
      : (player.data && Array.isArray(player.data._sources) ? player.data._sources : null);
    if (!siblings || siblings.length < 2) { pendingFallbackResumeMs = null; return false; }
    session = { title: player.title || '', sources: siblings.slice(), tried: new Set([failedProvider]), pickedSource: null };
    rememberDetailSession(session);
  } else {
    session.tried = new Set([...(session.tried || []), failedProvider]);
  }
  const cacheKey = window.CinelabUnify ? window.CinelabUnify.cacheKeyOf(session.title || detailUrl) : String(detailUrl);
  let health = {}; let lastWorking = {};
  try {
    const all = api.sourceHealth ? await api.sourceHealth.getAll() : null;
    health = all?.health || {};
    lastWorking = all?.lastWorking || {};
  } catch { /* keep first-seen order */ }
  const ranked = window.CinelabSourceHealth
    ? window.CinelabSourceHealth.rankSources(session.sources, cacheKey, health, lastWorking)
    : session.sources.slice();
  session.pickedSource = null; // a failing manual pick is outranked — manual preference no longer applies
  session.fallbackTo = null;
  for (const candidate of ranked) {
    if (!candidate || candidate.apiName == null) continue;
    const name = candidate.apiName;
    if (name === failedProvider) continue; // the source that just died is never re-attempted in this pass
    if ((session.tried || new Set()).has(name)) continue; // known-bad — never re-attempt
    const target = { apiName: name, url: candidate.url, quality: candidate.quality, year: candidate.year, name: candidate.name };
    // Mark tried up front — an exception must never leave a dead source eligible.
    session.tried = new Set([...(session.tried || []), name]);
    pendingFallbackResumeMs = resumeHintMs; // keep the hand-off alive across failed attempts
    let switched = false;
    try {
      switched = await switchPlayerProvider(target);
    } catch (err) {
      console.warn('in-player redirect failed', err);
      switched = false;
    }
    if (switched) {
      toast(`Playing from ${providerDisplayName(name)}`, 'success');
      return true; // attachSource consumed the one-shot hand-off
    }
    lastRedirectFailures.push(name);
    try { api.sourceHealth?.record({ provider: name, ok: false })?.catch(() => {}); } catch { /* health non-fatal */ }
  }
  pendingFallbackResumeMs = null; // every remaining candidate failed — no hint outlives this handler
  return false; // caller falls back to the detail-screen path
}

async function handleFatalPlayback() {
  if ($('#player-overlay').hidden || player.failureHandled) return;
  if (player.provider === 'local') {
    // A local file that won't demux: stay honest, bail out, keep the download.
    player.failureHandled = true;
    toast('The downloaded file isn’t playable yet — let the download finish and try again.', 'error');
    await closePlayer();
    return;
  }
  player.failureHandled = true;
  // Capture the position before closePlayer() tears the <video> down — the
  // fallback source re-reads progress under a DIFFERENT provider key, so
  // without this the user loses their place after a source switch.
  const absDur = absoluteDurationSec();
  const posMs = Math.floor(absoluteCurrentSec() * 1000);
  const durMs = Number.isFinite(absDur) && absDur > 0 ? Math.floor(absDur * 1000) : 0;
  if (posMs > 10000) {
    pendingFallbackResumeMs = posMs;
    if (player.progressKey && durMs) {
      try { api.progress.set(player.progressKey, posMs, durMs); } catch { /* best effort */ }
    }
  }
  const failedProvider = player.provider;
  const detailUrl = player.detailUrl;
  lastRedirectFailures = [failedProvider];
  const redirectResumeMs = Number.isFinite(posMs) && posMs > 0 ? posMs : 0;
  try { api.sourceHealth?.record({ provider: failedProvider, ok: false })?.catch(() => {}); } catch { /* health non-fatal */ }
  try {
    if (await tryRedirectToBetterSource(failedProvider, detailUrl, redirectResumeMs)) {
      player.failureHandled = false; // the redirect is a fresh attempt on a working source
      return; // still in the player, same position — no fallback UI needed
    }
  } catch (err) {
    console.warn('source redirect errored', err); // fall through to the detail-screen path
  }
  closePlayer();
  // The message is only reached when every candidate in the in-player pass was
  // tried and failed (nothing left to rank) — name them, cleaned.
  const exhaustionMessage = `This stream failed on every source (${exhaustionSourceNames(failedProvider)}) — choose a source.`;
  fallbackToNextSource(failedProvider, detailUrl).then((switched) => {
    if (!switched) toast(exhaustionMessage, 'error', 6000);
  }).catch(() => { toast(exhaustionMessage, 'error', 6000); });
}

/**
 * Play a file from the local disk through the loopback proxy (…/local?p=…&t=…).
 * Used by the Downloads screen so a still-running fMP4 remux can be watched
 * while it is being written — no provider pipeline, no library progress, no
 * source hopping; just the player overlay bound to the growing file.
 */
async function openLocalMedia(url, { title, subtitle } = {}) {
  // Bring down any in-flight player session first (mirrors what opening a new
  // stream from any entry point does).
  if (!$('#player-overlay').hidden || pipActiveNow()) await closePlayer();
  if (player.hls) { try { player.hls.destroy(); } catch { /* ignore */ } player.hls = null; }
  if (player.dash) { try { player.dash.destroy(); } catch { /* ignore */ } player.dash = null; }
  removeSubtitleTracks();
  player.activeSubtitle = null;
  player.subtitleOffsetSec = 0;
  player.provider = 'local';
  player.detailUrl = null;
  player.data = null;
  player.episode = null;
  player.episodeList = [];
  player.skipSegments = [];
  player.skippedSkipSegments = new Set();
  player.activeSkipSegment = null;
  clearSkipListener();
  player.failureHandled = true; // never source-hop a local file
  player.links = [];
  player.subtitles = [];
  player.title = title || 'Download';
  player.subtitle = subtitle || '';
  player.entry = null;
  player.progressKey = null;
  player.current = null;
  player.transcode = null;
  player.transcodeAvailable = false;
  player.reEncodeVideo = false;
  player.audioIndex = 0;
  player.sources = [];
  player.lastSeekAt = 0;
  player.seekRecoveryUsed = false;
  player.seekErrorToastShown = false;
  $('#pc-skip').hidden = true;
  $('#player-title').textContent = player.title;
  $('#player-subtitle').textContent = player.subtitle;
  $('#pc-engine').textContent = 'Local file';
  $('#player-source-count').textContent = '';
  $('#player-panel-toggle').hidden = true;
  $('#player-panel').hidden = true;
  $('#pc-download').title = 'Download this stream';
  $('#player-overlay').hidden = false;
  maybeStartPreroll({ resumePositionMs: 0, autoPlayNext: false, retry: false, local: true }); // fresh local starts may show the intro
  video.src = url;
  startMainPlaybackOrDefer(); // defers behind an active pre-roll intro
  setPlayIcon(true);
  pokeHud();
}

function openPlayer({ provider, detailUrl, data, episode, title, subtitle, entry, links, subtitles, episodeList, sources }) {
  player.autoplayNext = autoplayNextPending; // one-shot: true only for the autoplay-next-episode chain
  player.retryAttach = retryPending;         // one-shot: true only for the Retry action after exhaustion
  autoplayNextPending = false;
  retryPending = false;
  player.provider = provider;
  player.detailUrl = detailUrl;
  player.data = data;
  player.episode = episode || null;
  player.episodeList = episodeList || [];
  // A new playback session starts without the previous session's subtitle selection
  // or timing nudge — the next episode must never inherit them.
  player.activeSubtitle = null;
  player.subtitleOffsetSec = 0;
  player.skipSegments = [];
  player.skippedSkipSegments = new Set();
  player.activeSkipSegment = null;
  clearSkipListener(); // a pending metadata listener from the previous title must not fire into this session
  player.failureHandled = false; // one fallback decision per player session
  $('#pc-skip').hidden = true;
  player.links = links;
  player.subtitles = subtitles;
  player.title = title || '';
  player.subtitle = subtitle || '';
  player.entry = entry || null;
  player.progressKey = episode
    ? `${provider}:${detailUrl}::${episode.season ?? 1}::${episode.episode ?? 0}`
    : `${provider}:${detailUrl}`;
  // Common playback lifecycle: register a hidden resume marker so Continue Watching
  // can find this title from every entry point. Hidden entries stay out of bookmarks;
  // an existing entry keeps whatever flag it had (never downgrade a visible bookmark).
  const resumeEntryKey = `${provider}:${detailUrl}`;
  api.library.list().then((items) => {
    if ((items || []).some((item) => item && item.key === resumeEntryKey)) return null;
    return api.library.upsert({
      key: resumeEntryKey, provider, url: detailUrl, name: title || entry?.name || 'Untitled',
      posterUrl: entry?.posterUrl || null, posterHeaders: entry?.posterHeaders || null,
      type: entry?.type || null, hidden: true,
    });
  }).catch((err) => console.warn('[continue-watching] could not register playback', err));
  $('#player-title').textContent = player.title;
  $('#player-subtitle').textContent = player.subtitle;
  player.sources = Array.isArray(sources) && sources.length ? sources.slice() : [];
  $('#player-overlay').hidden = false;
  $('#player-panel').hidden = true;
  const chipCount = player.sources.length > 1 ? player.sources.length : links.length;
  $('#player-source-count').textContent = `${chipCount} source${chipCount === 1 ? '' : 's'}`;
  $('#player-panel-toggle').hidden = false;
  $('#pc-engine').textContent = 'Resolving…';
  renderPlayerSources();
  attachSource(bestLink(links, state.settings?.defaultQuality));
  refreshLibraryButton();
  loadSkipSegments();
  pokeHud();
  // If a fullscreen session outlived the previous player, re-park the dialog/toast roots in it.
  try { syncOverlayLayers(); } catch { /* noop */ }
}

/* ═══════════ home filters: provider rows (client-side) + TMDB discover ═══════════ */
let homeFilter = 'all';

function homeTypeMatches(bucket) {
  if (homeFilter === 'all') return true;
  return bucket === homeFilter;
}

/** Hide/show provider poster cards per the type filter; collapse rows left empty. */
function applyHomeFilter() {
  const body = $('#home-body');
  if (!body) return;
  for (const row of $$('.section-row', body)) {
    let visible = 0;
    for (const card of $$('.poster-card', row)) {
      const match = homeTypeMatches(card.dataset.filterType || 'other');
      card.dataset.filterHidden = match ? '' : '1';
      if (match) visible += 1;
    }
    row.classList.toggle('filtered-empty', visible === 0);
  }
}

function initHomeTypeBar() {
  const bar = $('#home-type-bar');
  if (!bar || bar.dataset.wired) return;
  bar.dataset.wired = '1';
  for (const btn of $$('#home-type button')) {
    btn.addEventListener('click', () => {
      homeFilter = btn.dataset.ht || 'all';
      $$('#home-type button').forEach((b) => b.classList.toggle('active', b === btn));
      applyHomeFilter();
    });
  }
}

const homeDiscover = { mediaType: 'movie', genre: '', year: '', sort: 'popular', page: 1, totalPages: 1, loading: false, built: false };

async function renderHomeDiscover(reset = true) {
  const wrap = $('#home-tmdb');
  if (!wrap) return;
  let hasKey = false;
  try { hasKey = !!((await api.tmdb.status())?.hasKey); } catch { hasKey = false; }
  if (!hasKey) { wrap.hidden = true; return; }
  wrap.hidden = false;
  initHomeDiscoverControls();
  const grid = $('#home-tmdb-grid');
  const status = $('#home-tmdb-status');
  const more = $('#home-tmdb-more');
  if (reset) { homeDiscover.page = 1; homeDiscover.totalPages = 1; }
  if (homeDiscover.loading) return;
  homeDiscover.loading = true;
  status.hidden = false;
  status.textContent = reset ? 'Loading…' : 'Loading more…';
  try {
    const res = await api.tmdb.discover({
      mediaType: homeDiscover.mediaType,
      genre: homeDiscover.genre,
      year: homeDiscover.year,
      sort: homeDiscover.sort,
      page: homeDiscover.page,
    });
    homeDiscover.totalPages = res.totalPages || 1;
    if (reset) grid.innerHTML = '';
    for (const item of res.items || []) grid.appendChild(exploreCardNode(item));
    status.hidden = true;
    more.hidden = homeDiscover.page >= homeDiscover.totalPages;
    if (reset && !grid.children.length) {
      status.hidden = false;
      status.textContent = 'No titles match those filters.';
    }
  } catch (err) {
    status.hidden = false;
    status.textContent = cleanBridgeError(err) || 'TMDB is unreachable right now.';
    more.hidden = true;
  } finally {
    homeDiscover.loading = false;
  }
}

function initHomeDiscoverControls() {
  const media = $('#home-discover-media');
  if (media && !media.dataset.wired) {
    media.dataset.wired = '1';
    for (const btn of $$('#home-discover-media button')) {
      btn.addEventListener('click', async () => {
        if (homeDiscover.mediaType === btn.dataset.dm) return;
        homeDiscover.mediaType = btn.dataset.dm;
        $$('#home-discover-media button').forEach((b) => b.classList.toggle('active', b === btn));
        const genreSel = $('#home-genre');
        await refreshGenreSelects([genreSel], homeDiscover.mediaType, homeDiscover.genre);
        homeDiscover.genre = genreSel.value;
        renderHomeDiscover(true);
      });
    }
  }
  const yearSel = $('#home-year');
  if (yearSel && !yearSel.dataset.filled) { fillYearSelect(yearSel, homeDiscover.year); yearSel.dataset.filled = '1'; }
  const genreSel = $('#home-genre');
  if (genreSel && !genreSel.dataset.filled) {
    genreSel.dataset.filled = '1';
    genreOptions(homeDiscover.mediaType).then((list) => fillGenreSelect(genreSel, list, homeDiscover.genre));
  }
  const sortSel = $('#home-sort');
  if (sortSel && !sortSel.dataset.wired) {
    sortSel.dataset.wired = '1';
    sortSel.addEventListener('change', (e) => { homeDiscover.sort = e.target.value; renderHomeDiscover(true); });
  }
  if (yearSel && !yearSel.dataset.wired) {
    yearSel.dataset.wired = '1';
    yearSel.addEventListener('change', (e) => { homeDiscover.year = e.target.value; renderHomeDiscover(true); });
  }
  if (genreSel && !genreSel.dataset.wired) {
    genreSel.dataset.wired = '1';
    genreSel.addEventListener('change', (e) => { homeDiscover.genre = e.target.value; renderHomeDiscover(true); });
  }
  const more = $('#home-tmdb-more');
  if (more && !more.dataset.wired) {
    more.dataset.wired = '1';
    more.addEventListener('click', async () => {
      if (homeDiscover.loading || homeDiscover.page >= homeDiscover.totalPages) return;
      homeDiscover.page += 1;
      await renderHomeDiscover(false);
    });
  }
}

/* ═══════════ skip segments (IntroDB / AniSkip via main process) ═══════════ */
function skipTypeLabel(type) {
  if (type === 'intro') return 'intro';
  if (type === 'outro') return 'outro';
  if (type === 'recap') return 'recap';
  return 'segment';
}

/** Detach the pending skip-segments metadata listener, if any. */
function clearSkipListener() {
  if (player.skipMetadataHandler) {
    try { video.removeEventListener('loadedmetadata', player.skipMetadataHandler); } catch { /* element may be gone */ }
    player.skipMetadataHandler = null;
  }
}

function loadSkipSegments() {
  const settings = state.settings || {};
  if (!settings.skipIntroOutro) return;
  const key = player.progressKey; // captured BEFORE any await — stale responses must not land
  if (!key) return;
  const season = player.episode?.season ?? 1;
  const number = player.episode?.episode ?? 1;
  const entry = player.entry || {};
  const mediaType = player.episode ? 'tv' : (/movie/i.test(String(entry.type || '')) ? 'movie' : undefined);
  const year = Number(entry.year) || undefined;
  const isCurrent = () => player.progressKey === key && !$('#player-overlay').hidden;
  const fetchSegments = async () => {
    try {
      const durationSec = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined;
      const segments = await api.skip.segments({ title: player.title, season, episode: number, durationSec, year, mediaType });
      if (isCurrent()) player.skipSegments = Array.isArray(segments) ? segments : [];
    } catch {
      if (isCurrent()) player.skipSegments = [];
    }
  };
  if (Number.isFinite(video.duration) && video.duration > 0) {
    fetchSegments();
    return;
  }
  clearSkipListener(); // one listener per playback session — never stack across switches
  player.skipMetadataHandler = () => {
    player.skipMetadataHandler = null;
    fetchSegments();
  };
  video.addEventListener('loadedmetadata', player.skipMetadataHandler, { once: true });
}

function updateSkipUi() {
  const btn = $('#pc-skip');
  const segments = player.skipSegments;
  if (!segments.length) { btn.hidden = true; player.activeSkipSegment = null; return; }
  const t = absoluteCurrentSec();
  let seg = null;
  for (const s of segments) {
    if (t >= s.start && t < s.end) { seg = s; break; }
  }
  if (!seg || player.skippedSkipSegments.has(seg.start)) { btn.hidden = true; player.activeSkipSegment = null; return; }
  player.activeSkipSegment = seg;
  const label = skipTypeLabel(seg.type);
  if (state.settings?.skipAuto) {
    player.skippedSkipSegments.add(seg.start);
    seekToAbsolute(seg.end);
    btn.hidden = true;
    toast(`Skipped ${label}`, 'info', 1800);
    return;
  }
  btn.textContent = `Skip ${label}`;
  btn.hidden = false;
}

function scrobbleCurrent() {
  const s = state.settings || {};
  const secretSet = s.secretSet || {};
  if (!secretSet.traktClientId || !secretSet.traktClientSecret) return; // credentials never leave the main process
  const ep = player.episode;
  const entry = player.entry || {};
  const year = Number(entry.year) || undefined;
  const mediaType = ep ? 'tv' : (/movie/i.test(String(entry.type || '')) ? 'movie' : undefined);
  api.trakt.scrobble({ title: player.title, season: ep ? ep.season ?? 1 : undefined, episode: ep ? ep.episode ?? undefined : undefined, year, mediaType })
    .then((res) => {
      if (res && res.scrobbled) toast(`Scrobbled to Trakt · ${(res.resolved && res.resolved.name) || player.title}`, 'success', 2600);
    })
    .catch(() => { /* best effort — never disturb playback */ });
}

function currentSubtitles() { return player.subtitles || []; }

function renderPlayerSources() {
  const list = $('#player-sources-list');
  list.innerHTML = '';
  renderPlayerProviders();
  (player.links || []).forEach((link, i) => {
    const btn = el('button', `source-item${player.current === link ? ' active' : ''}`);
    const kind = link.isM3u8 ? 'HLS' : link.isDash ? 'DASH' : (link.type || 'VIDEO');
    btn.innerHTML = `<span class="link-kind ${link.isM3u8 ? 'm3u8' : ''}">${escapeHtml(String(kind))}</span>`
      + `<span style="min-width:0"><strong>${escapeHtml(link.name || `Source ${i + 1}`)}</strong><small>${escapeHtml(link.source || '')}${link.quality ? ` · ${escapeHtml(String(link.quality))}p` : ''}</small></span>`;
    btn.onclick = () => { player.seekRecoveryUsed = false; attachSource(link); };
    list.appendChild(btn);
  });
  const subList = $('#player-subs-list');
  subList.innerHTML = '';
  const subs = currentSubtitles();
  // The subtitles section is always offered — external actions live here even
  // when the provider ships none.
  $('#player-subs-head').hidden = false;
  for (const sub of subs) {
    const btn = el('button', 'source-item');
    btn.innerHTML = `<span class="link-kind">CC</span><span style="min-width:0"><strong>${escapeHtml(sub.lang || 'Subtitle')}</strong><small>${escapeHtml(sub.text ? `local/download · ${sub.source || 'external'}` : (sub.url || ''))}</small></span>`;
    btn.onclick = () => attachSubtitle(sub);
    if (sub.external) {
      const row = el('div', 'sub-external-row');
      row.appendChild(btn);
      const remove = el('button', 'sub-remove');
      remove.innerHTML = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
      remove.title = 'Remove this external subtitle';
      remove.setAttribute('aria-label', 'Remove this external subtitle');
      remove.onclick = (e) => { e.stopPropagation(); removeExternalSubtitle(sub); };
      row.appendChild(remove);
      subList.appendChild(row);
    } else {
      subList.appendChild(btn);
    }
  }
  // External subtitle actions — always available.
  const fromFile = el('button', 'source-item');
  fromFile.innerHTML = '<span class="link-kind ext">FILE</span><span style="min-width:0"><strong>From file…</strong><small>SRT, VTT or ASS from this device</small></span>';
  fromFile.onclick = async () => {
    try {
      const picked = await api.subtitlePickFile();
      if (!picked) return; // cancelled
      await registerExternalSubtitle({ name: picked.name, text: picked.text, source: 'file' });
    } catch (err) {
      toast(`Could not read that file: ${(err && err.message) || err}`, 'error');
    }
  };
  const fromUrl = el('button', 'source-item');
  fromUrl.innerHTML = '<span class="link-kind ext">URL</span><span style="min-width:0"><strong>From URL…</strong><small>A direct link to a .srt/.vtt/.ass file</small></span>';
  fromUrl.onclick = () => openSubtitleUrlModal();
  const fromOs = el('button', 'source-item');
  fromOs.innerHTML = '<span class="link-kind ext">OS</span><span style="min-width:0"><strong>Search OpenSubtitles…</strong><small>Download matching subtitles for this title</small></span>';
  fromOs.onclick = () => openSubtitleSearchModal();
  subList.append(fromFile, fromUrl, fromOs);
  renderSubtitleTiming();
}

/** Subtitle timing nudge — persistent only for the playback session. Shows/hides
 *  itself based on whether a subtitle is active; applies by re-attaching with a
 *  shifted VTT (never mutates the user's file). */
function fmtSubtitleOffset(sec) {
  const v = Math.round((Number(sec) || 0) * 10) / 10;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}s`;
}
function syncSubtitleTimingLabel() {
  const label = $('#player-sub-timing-value');
  if (label) label.textContent = fmtSubtitleOffset(player.subtitleOffsetSec);
}
function adjustSubtitleOffset(deltaSec) {
  const next = Math.max(-30, Math.min(30, (Number(player.subtitleOffsetSec) || 0) + deltaSec));
  player.subtitleOffsetSec = Math.round(next * 10) / 10;
  syncSubtitleTimingLabel();
  syncSubtitleTracks(); // re-attach with the new shift — cheap, track rebuilt from memoized VTT
}
function renderSubtitleTiming() {
  let row = $('#player-sub-timing');
  if (!player.activeSubtitle) { if (row) row.hidden = true; return; }
  if (!row) {
    const subList = $('#player-subs-list');
    row = el('div', 'sub-timing');
    row.id = 'player-sub-timing';
    row.innerHTML = '<span class="sub-timing-label">Subtitle timing</span>'
      + '<div class="sub-timing-btns">'
      + '<button type="button" class="sub-timing-btn" data-delta="-1">−1s</button>'
      + '<button type="button" class="sub-timing-btn" data-delta="-0.1">−0.1</button>'
      + '<span class="sub-timing-value" id="player-sub-timing-value">0.0s</span>'
      + '<button type="button" class="sub-timing-btn" data-delta="0.1">+0.1</button>'
      + '<button type="button" class="sub-timing-btn" data-delta="1">+1s</button>'
      + '</div>'
      + '<button type="button" class="sub-timing-reset">Reset</button>';
    row.title = 'Delay (+) or advance (−) the subtitle cues relative to the video';
    subList.appendChild(row);
    row.querySelectorAll('.sub-timing-btn').forEach((btn) => {
      btn.addEventListener('click', () => adjustSubtitleOffset(Number(btn.dataset.delta) || 0));
    });
    const reset = row.querySelector('.sub-timing-reset');
    if (reset) reset.addEventListener('click', () => { player.subtitleOffsetSec = 0; syncSubtitleTimingLabel(); syncSubtitleTracks(); });
  }
  row.hidden = false;
  syncSubtitleTimingLabel();
}

/**
 * "Switch provider" group inside the player panel. Search shows an "N sources"
 * chip for titles carried by several providers; the player panel used to list
 * only the current provider's own links, so the two counts never matched.
 * Every source from the originating (unified) card is listed here; switching
 * re-resolves links on that provider and swaps the stream in place, keeping
 * the same position.
 */
function renderPlayerProviders() {
  const oldHead = $('#player-providers-head');
  if (oldHead) oldHead.remove();
  const oldList = $('#player-providers-list');
  if (oldList) oldList.remove();
  const sources = player.sources || [];
  if (sources.length <= 1) return;
  const head = el('div', 'panel-head', 'Switch provider');
  head.id = 'player-providers-head';
  const list = el('div', 'panel-list');
  list.id = 'player-providers-list';
  for (const source of sources) {
    const current = source.apiName === player.provider;
    const btn = el('button', `source-item${current ? ' active' : ''}`);
    btn.disabled = current;
    const label = providerDisplayName(source.apiName);
    const meta = [
      source.quality ? `${source.quality}p` : null,
      source.year != null ? String(source.year) : null,
      source.name || null,
    ].filter(Boolean).join(' · ');
    btn.innerHTML = `<span class="link-kind">${escapeHtml((source.apiName || '?').slice(0, 4).toUpperCase())}</span>`
      + `<span style="min-width:0"><strong>${escapeHtml(label)}</strong><small>${escapeHtml(meta)}</small></span>`;
    btn.onclick = () => switchPlayerProvider(source);
    list.appendChild(btn);
  }
  const subsHead = $('#player-subs-head');
  subsHead.before(head, list);
}

async function switchPlayerProvider(target) {
  if (!target || !target.apiName || target.apiName === player.provider) return false;
  saveProgressNow(); // persist position under the OUTGOING provider's key before it changes
  const resumeMs = Math.floor(absoluteCurrentSec() * 1000); // absolute — includes any transcode offset
  const dismissSwitchToast = toastLoading(`Switching to ${providerDisplayName(target.apiName)}…`);
  try {
    const d = await api.bridge.load(target.apiName, target.url);
    if (!d) throw new Error('No data from that source');
    const kind = d.kind || 'unknown';
    const isEp = kind === 'anime' || kind === 'tvseries';
    let links, subtitles, data, progressKey, episode = null, episodeList = [];
    if (isEp) {
      const flat = flattenEpisodes(d).flatMap((g) => g.episodes);
      if (!flat.length) throw new Error('No episodes on that source');
      const want = player.episode;
      const ep = want
        ? (flat.find((e) => (e.season ?? 1) === (want.season ?? 1) && (e.episode ?? 0) === (want.episode ?? 0)) || flat[0])
        : flat[0];
      // The subtitle selection (if any) is dropped only AFTER the replacement stream
      // resolves — a failed switch must leave the current episode and its subtitle untouched.
      const res = await api.bridge.loadLinks(target.apiName, ep.data, ep.episode != null ? String(ep.episode) : null);
      links = (res && res.links) || [];
      subtitles = (res && res.subtitles) || [];
      episode = ep; episodeList = flat; data = ep.data;
      progressKey = `${target.apiName}:${target.url}::${ep.season ?? 1}::${ep.episode ?? 0}`;
      player.title = d.name || player.title;
      player.subtitle = `${episodeSummary(ep)}${ep.name ? ` · ${ep.name}` : ''}`;
      $('#player-title').textContent = player.title;
      $('#player-subtitle').textContent = player.subtitle;
    } else {
      data = kind === 'torrent' ? (d.magnet || d.torrent) : d.dataUrl;
      if (!data) throw new Error('No playable data on that source');
      const res = await api.bridge.loadLinks(target.apiName, data, null);
      links = (res && res.links) || [];
      subtitles = (res && res.subtitles) || [];
      progressKey = `${target.apiName}:${target.url}`;
    }
    if (!links.length) throw new Error('No playable links on that source');
    // Links are confirmed — the switch will proceed. If the provider fell back to a
    // different episode, drop the outgoing subtitle HERE (not before resolution), so a
    // failed switch never strands the current episode's selection.
    if (episode && player.episode && (episode.season ?? 1) === (player.episode.season ?? 1) && (episode.episode ?? 0) === (player.episode.episode ?? 0)) {
      // same episode — keep the selection
    } else if (episode && player.activeSubtitle) {
      player.activeSubtitle = null;
      player.subtitleOffsetSec = 0;
      renderSubtitleTiming(); // hoisted — hides the nudge row with the dropped selection
    }
    if (player.hls) { player.hls.destroy(); player.hls = null; }
    if (player.dash) { try { player.dash.destroy(); } catch { /* ignore */ } player.dash = null; }
    dismissSwitchToast(); // the "Switching…" status is over — the new source is taking over
    player.provider = target.apiName;
    player.detailUrl = target.url;
    player.data = data;
    player.episode = episode;
    player.episodeList = episodeList;
    player.links = links;
    player.subtitles = subtitles;
    player.progressKey = progressKey;
    player.current = null;
    if (resumeMs > 20000) pendingFallbackResumeMs = resumeMs; // one-shot hand-off, same mechanism as fatal fallback
    const chipCount = player.sources.length > 1 ? player.sources.length : links.length;
    $('#player-source-count').textContent = `${chipCount} source${chipCount === 1 ? '' : 's'}`;
    attachSource(bestLink(links, state.settings?.defaultQuality));
    renderPlayerSources();
    refreshLibraryButton();
    player.failureHandled = false; // a source switch starts a fresh attempt
    return true;
  } catch (err) {
    dismissSwitchToast(); // never stack a stale "Switching…" under the failure toast
    toast(`Couldn’t switch source: ${cleanBridgeError(err)}`, 'error');
    return false;
  }
}

/* ── subtitle conversion: SRT / ASS → WebVTT (what <track> understands) ── */
function vttTimestamp(h, m, s, frac) {
  const ms = String(frac).padEnd(3, '0').slice(0, 3);
  return `${String(h).padStart(2, '0')}:${m}:${s}.${ms}`;
}
function normalizeVttText(t) {
  // VTT allows only '.' millisecond separators; some servers write SRT-style commas into VTT files.
  return t.replace(/((?:\d{1,3}:)?\d{1,2}:\d{2}),(\d{1,3})/g, '$1.$2');
}
function srtToVtt(t) {
  const rawBlocks = [];
  let cur = [];
  for (const l of t.split('\n')) {
    if (!l.trim()) { if (cur.length) { rawBlocks.push(cur.join('\n')); cur = []; } continue; }
    cur.push(l);
  }
  if (cur.length) rawBlocks.push(cur.join('\n'));
  const cues = [];
  for (const block of rawBlocks) {
    const lines = block.split('\n').map((l) => l.replace(/\s+$/g, '')).filter((l) => l.trim());
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti === -1) continue;
    const m = /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/.exec(lines[ti]);
    if (!m) continue;
    const cue = `${vttTimestamp(m[1], m[2], m[3], m[4])} --> ${vttTimestamp(m[5], m[6], m[7], m[8])}`;
    cues.push(`${cue}\n${lines.slice(ti + 1).join('\n')}`);
  }
  return cues.length ? `WEBVTT\n\n${cues.join('\n\n')}\n` : null;
}
function assTimeToVtt(t) {
  const m = /(\d+):(\d{2}):(\d{2})[.](\d{1,2})/.exec(t || '');
  if (!m) return null;
  return vttTimestamp(m[1], m[2], m[3], m[4]);
}
function assToVtt(t) {
  const lines = t.split('\n');
  // ASS keeps a Format: line inside [V4+ Styles] too — grabbing the first one (the
  // styles one) left iStart/iEnd/iText pointing at style fields, so event fields in
  // any other order produced zero cues. Track the section and prefer the [Events]
  // Format; a non-events Format is usable only when it carries start/end/text.
  let section = '';
  let formatEvents = null;
  let formatOther = null;
  const rows = [];
  for (const line of lines) {
    const sec = /^\s*\[([^\]]+)\]/.exec(line);
    if (sec) { section = sec[1].toLowerCase(); continue; }
    if (/^\s*Format:/i.test(line)) {
      const fields = line.slice(line.indexOf(':') + 1).split(',').map((s) => s.trim().toLowerCase());
      if (/events/.test(section)) { if (!formatEvents) formatEvents = fields; }
      else if (!formatOther) formatOther = fields;
      continue;
    }
    if (/^\s*Dialogue:/i.test(line)) rows.push(line.slice(line.indexOf(':') + 1));
  }
  const core = (f) => f && f.includes('start') && f.includes('end') && f.includes('text');
  const format = core(formatEvents) ? formatEvents : (core(formatOther) ? formatOther : null);
  const idx = (name, fallback) => {
    const i = format ? format.indexOf(name) : -1;
    return i >= 0 ? i : fallback;
  };
  const iStart = idx('start', 1);
  const iEnd = idx('end', 2);
  const iText = idx('text', 9);
  const cues = [];
  const trailing = format ? Math.max(0, format.length - 1 - iText) : 0; // fields AFTER text, when Format puts Text mid-line
  for (const row of rows) {
    const parts = row.split(',');
    const start = assTimeToVtt(parts[iStart]);
    const end = assTimeToVtt(parts[iEnd]);
    const body = (trailing ? parts.slice(iText, parts.length - trailing) : parts.slice(iText)).join(',')
      .replace(/\{[^}]*\}/g, '') // override tags like {\an8}
      .replace(/\\N/gi, '\n')
      .replace(/\\h/g, ' ')
      .trim();
    if (start && end && body) cues.push(`${start} --> ${end}\n${body}`);
  }
  return cues.length ? `WEBVTT\n\n${cues.join('\n\n')}\n` : null;
}
function toWebVtt(text) {
  const t = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!t) return null;
  if (/^WEBVTT\b/i.test(t)) return normalizeVttText(t);
  if (/^\[Script Info\]/im.test(t) || /^Dialogue:/im.test(t)) return assToVtt(t);
  return srtToVtt(t);
}

/* ── WebVTT cue shifting — ffmpeg-path playback restarts the stream at -ss <offset>,
   so video.currentTime 0 ≡ absolute offsetSec. Cues are absolute file times and must
   move EARLIER by that offset; the user's own timing nudge adds on top. */
function parseVttTimestampMs(h, m, s, frac) {
  const ms = Number(String(frac || '0').padEnd(3, '0').slice(0, 3));
  return ((((Number(h) || 0) * 60 + (Number(m) || 0)) * 60 + (Number(s) || 0)) * 1000) + (Number.isFinite(ms) ? ms : 0);
}
function formatVttTimestampMs(ms) {
  let rest = Math.max(0, Math.round(ms));
  const h = Math.floor(rest / 3600000); rest -= h * 3600000;
  const m = Math.floor(rest / 60000); rest -= m * 60000;
  const s = Math.floor(rest / 1000); const msPart = rest - s * 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(msPart).padStart(3, '0')}`;
}
const VTT_CUE_LINE_RE = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s+-->\s+(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})(.*)$/;
/** Shift every cue by `shiftMs` (positive = cues later). Cues ending at or before
 *  zero are dropped with their whole block; partially overlapping cues clamp at 0. */
function shiftVttCues(text, shiftMs) {
  const ms = Math.round(Number(shiftMs) || 0);
  if (!ms) return String(text || '');
  const rawBlocks = [];
  let curBlock = [];
  for (const l of String(text || '').split('\n')) {
    if (!l.trim()) { if (curBlock.length) { rawBlocks.push(curBlock.join('\n')); curBlock = []; } continue; }
    curBlock.push(l);
  }
  if (curBlock.length) rawBlocks.push(curBlock.join('\n'));
  const out = [];
  for (const block of rawBlocks) {
    if (/^WEBVTT\b/i.test(block.trimStart())) { out.push(block); continue; } // header (incl. NOTE blocks before cues are kept as-is)
    const lines = block.split('\n');
    const ti = lines.findIndex((l) => l.includes('-->'));
    if (ti === -1) { out.push(block); continue; } // cue identifiers/text with no timeline line stay untouched
    const m = VTT_CUE_LINE_RE.exec(lines[ti].trim());
    if (!m) { out.push(block); continue; } // unparsable timeline stays as-is rather than dropping content
    const start = parseVttTimestampMs(m[1] || 0, m[2], m[3], m[4]) + ms;
    const end = parseVttTimestampMs(m[5] || 0, m[6], m[7], m[8]) + ms;
    if (!(end > 0)) continue; // cue fell wholly before the restart offset — drop it
    const clampedStart = Math.max(0, start);
    lines[ti] = `${formatVttTimestampMs(clampedStart)} --> ${formatVttTimestampMs(end)}${m[9] || ''}`;
    out.push(lines.join('\n'));
  }
  return out.join('\n\n');
}
window.CinelabSubtitle = { toWebVtt, srtToVtt, assToVtt, shiftVttCues };

let externalSubId = 0;
// Generation for subtitle attach/re-attach work: every syncSubtitleTracks/attachSubtitle
// bumps this; completions carrying an older generation are stale and bail — an older
// request finishing LAST must never attach cues shifted by an outdated offset.
let subAttachGen = 0;

/** Resolve a subtitle's WebVTT text — either it was created from text (local file /
 *  OpenSubtitles download) or it needs fetching+converting from a URL. Memoized on the
 *  sub object: every transcode restart (seek) re-runs the subtitle attach, and a
 *  multi-MB remote file must not re-download per seek. Cache the bytes, not the shifts —
 *  cue shifting is applied per attach. */
async function vttTextFor(sub) {
  if (sub._vttMemo) return sub._vttMemo;
  let vtt = null;
  if (typeof sub.text === 'string' && sub.text.trim()) vtt = toWebVtt(sub.text);
  else {
    const raw = await fetchSubtitleText(sub.url, sub.headers);
    vtt = toWebVtt(raw);
  }
  if (vtt) sub._vttMemo = vtt;
  return vtt;
}

/** Net subtitle cue shift in seconds for the current playback position: the user's
 *  delay nudge minus the ffmpeg restart offset (stream time 0 ≡ absolute offsetSec). */
function subtitleShiftSec() {
  const user = Number(player.subtitleOffsetSec) || 0;
  const transcode = player.transcode && Number.isFinite(player.transcode.offsetSec) ? player.transcode.offsetSec : 0;
  return user - transcode;
}

/** Remove every subtitle <track>, revoking blob: URLs so re-attaches don't leak them. */
function removeSubtitleTracks() {
  $$('track', video).forEach((t) => {
    if (t.src && t.src.startsWith('blob:')) { try { URL.revokeObjectURL(t.src); } catch { /* ignore */ } }
    t.remove();
  });
}

const MAX_SUBTITLE_BYTES = 10 * 1024 * 1024; // real .srt/.vtt files are << 1 MB
async function fetchSubtitleText(url, headers) {
  const src = await mediaUrl(url, headers || undefined);
  const res = await fetch(src);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  // Bounded read — a "subtitle" link pointing at a huge file must not eat renderer memory.
  if (res.body && res.body.getReader) {
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_SUBTITLE_BYTES) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new Error('That subtitle file is too large (>10 MB)');
      }
      chunks.push(value);
    }
    return new TextDecoder().decode(chunks.length === 1 ? chunks[0] : concatBytes(chunks, total));
  }
  return res.text();
}
function concatBytes(chunks, total) {
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}
function appendSubtitleTrack(src, sub, { silent = false } = {}) {
  const track = document.createElement('track');
  track.kind = 'subtitles';
  if (sub && sub.id) track.dataset.subId = sub.id;
  track.label = (sub && sub.lang) || 'Subtitle';
  track.srclang = String(sub.lang || 'und').split(',')[0].slice(0, 5);
  track.src = src;
  track.default = true;
  if (!silent) {
    // The success toast fires only once the browser has actually loaded the track —
    // creating the <track> is not evidence it parsed. On failure the selection does
    // NOT silently stay "active": it is cleared and a real error is surfaced.
    track.addEventListener('load', () => {
      if (sub && player.activeSubtitle && player.activeSubtitle !== sub) return; // user moved on first
      toast('Subtitle track added', 'success');
    }, { once: true });
    track.addEventListener('error', () => {
      if (player.activeSubtitle === sub) player.activeSubtitle = null;
      toast('Couldn’t load that subtitle — the browser refused the track.', 'error');
      renderSubtitleTiming();
    }, { once: true });
  }
  video.appendChild(track);
  const textTrack = video.textTracks[video.textTracks.length - 1];
  if (textTrack) textTrack.mode = 'showing';
}

/** Re-attach the user's chosen subtitle after attachSource/restartTranscodeAt wiped the
 *  track elements (they rebuild the <video>). Silent — re-attach is cosmetic to the user. */
async function syncSubtitleTracks() {
  const sub = player.activeSubtitle;
  if (!sub || $('#player-overlay').hidden) return;
  const gen = ++subAttachGen;
  const stale = () => gen !== subAttachGen || player.activeSubtitle !== sub || $('#player-overlay').hidden;
  removeSubtitleTracks(); // idempotent: dropping replaced tracks is safe
  const url = sub.url || '';
  const shiftMs = Math.round(subtitleShiftSec() * 1000);
  try {
    // The direct-URL fast path is only valid with zero cue shift — a shifted
    // <track> cannot express it, so route through VTT fetch+convert+shift.
    if (!sub.text && shiftMs === 0 && /\.vtt(\?|$)/i.test(url)) {
      const src = await mediaUrl(url, sub.headers || undefined);
      if (stale()) return; // a newer re-attach owns the stage
      appendSubtitleTrack(src, sub, { silent: true });
      return;
    }
    const vtt = await vttTextFor(sub);
    if (stale()) return; // a newer re-attach owns the stage
    if (!vtt) return; // conversion failed — nothing to render, nothing to announce
    const shifted = shiftVttCues(vtt, shiftMs);
    const blobUrl = URL.createObjectURL(new Blob([shifted], { type: 'text/vtt' }));
    if (stale()) { URL.revokeObjectURL(blobUrl); return; } // a newer re-attach owns the stage
    appendSubtitleTrack(blobUrl, sub, { silent: true });
  } catch { /* subtitle host unreachable — video still works, cues absent */ }
}

async function attachSubtitle(sub) {
  const url = sub.url || '';
  // Remember the choice FIRST so a mid-attach track wipe still ends with the subtitle on.
  player.activeSubtitle = sub;
  const gen = ++subAttachGen;
  const stale = () => gen !== subAttachGen || player.activeSubtitle !== sub;
  const shiftMs = Math.round(subtitleShiftSec() * 1000);
  // The direct-URL fast path is only valid with zero cue shift.
  if (!sub.text && shiftMs === 0 && /\.vtt(\?|$)/i.test(url)) {
    // Trust the extension: straight into a <track> (no conversion round-trip).
    const src = await mediaUrl(url, sub.headers || undefined);
    if (stale()) return; // a newer selection/re-attach owns the stage — don't clobber it
    removeSubtitleTracks();
    appendSubtitleTrack(src, sub);
    renderSubtitleTiming();
    return;
  }
  // Anything else (SRT, ASS, mislabelled VTT, shifted cues, local files, OpenSubtitles text):
  // convert → shift → track.
  try {
    const vtt = await vttTextFor(sub);
    if (stale()) return; // a newer selection/re-attach stays
    if (!vtt) throw new Error('unsupported subtitle format');
    const shifted = shiftVttCues(vtt, shiftMs);
    const blobUrl = URL.createObjectURL(new Blob([shifted], { type: 'text/vtt' }));
    if (stale()) { URL.revokeObjectURL(blobUrl); return; } // a newer selection/re-attach stays
    removeSubtitleTracks();
    appendSubtitleTrack(blobUrl, sub);
  } catch {
    if (stale()) return; // stale failure — leave the newer selection alone
    player.activeSubtitle = null; // don't resurrect a subtitle the user couldn't get
    toast(sub.text ? 'Could not read that subtitle — expected SRT, WebVTT or ASS.' : 'No in-app renderer for this subtitle — opening externally.', 'info');
    if (url) api.openExternal(url);
  } finally {
    renderSubtitleTiming();
  }
}

/** Build an external-subtitle entry (label = file/title, session-only) and attach it. */
function registerExternalSubtitle({ name, text, url, lang, source }) {
  const label = (name || url || lang || 'External').replace(/\.(srt|vtt|ass|ssa)$/i, '').slice(0, 60);
  const sub = {
    id: `ext-${Date.now().toString(36)}-${(externalSubId += 1)}`,
    lang: label,
    url: url || '',
    headers: null,
    external: true,
    source: source || 'external',
    text: typeof text === 'string' ? text : undefined,
  };
  // Never duplicate the exact same external sub twice in a row (double click protection)
  const existing = (player.subtitles || []).find((s) => s.external && s.lang === sub.lang && s.url === sub.url && s.text === sub.text);
  if (existing) return attachSubtitle(existing);
  player.subtitles = [...(player.subtitles || []), sub];
  renderPlayerSources();
  return attachSubtitle(sub);
}

function removeExternalSubtitle(sub) {
  player.subtitles = (player.subtitles || []).filter((s) => s !== sub);
  $$('track', video).forEach((t) => {
    if (t.dataset && t.dataset.subId === sub.id) {
      if (t.src && t.src.startsWith('blob:')) URL.revokeObjectURL(t.src);
      t.remove();
    }
  });
  if (player.activeSubtitle === sub) player.activeSubtitle = null;
  renderPlayerSources();
}

/* ═══════════ external subtitles: URL + OpenSubtitles search ═══════════ */
function openSubtitleUrlModal() {
  openModal((card, close) => {
    card.appendChild(el('h2', null, 'Subtitle from URL'));
    const input = el('input', 'text-input wide-input');
    input.type = 'url';
    input.placeholder = 'https://example.com/movie.srt';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.setAttribute('aria-label', 'Subtitle URL');
    card.appendChild(input);
    card.appendChild(el('p', 'setting-hint', 'A direct link to a .srt, .vtt or .ass file. It attaches to the current playback only.'));
    const actions = el('div', 'modal-actions');
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    cancel.onclick = close;
    const add = el('button', 'btn btn-accent', 'Add subtitle');
    const submit = () => {
      const u = input.value.trim();
      if (!/^https?:\/\//i.test(u)) { toast('Only http(s) URLs are supported.', 'error'); return; }
      close();
      registerExternalSubtitle({ url: u, source: 'url' });
    };
    add.onclick = submit;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    actions.append(cancel, add);
    card.appendChild(actions);
    requestAnimationFrame(() => input.focus());
  });
}

function openSubtitleSearchModal() {
  const secretSet = (state.settings && state.settings.secretSet) || {};
  openModal((card, close) => {
    card.appendChild(el('h2', null, 'Search OpenSubtitles'));
    if (!secretSet.openSubtitlesApiKey) {
      card.appendChild(el('p', null, 'Cinelab searches opensubtitles.com, which needs a free API key (Consumers API). Add yours in Settings → Explore & tracking — it never leaves this device.'));
      const actions = el('div', 'modal-actions');
      const later = el('button', 'btn btn-ghost', 'Close');
      later.onclick = close;
      const go = el('button', 'btn btn-accent', 'Open Settings');
      go.onclick = () => { close(); navigate('#/settings'); renderRoute(); };
      actions.append(later, go);
      card.appendChild(actions);
      return;
    }
    const form = el('div', 'os-form');
    const qWrap = el('div', 'os-field os-wide');
    qWrap.appendChild(el('label', 'setting-hint', 'Title'));
    const q = el('input', 'text-input wide-input');
    q.type = 'text';
    q.value = player.title || '';
    q.autocomplete = 'off';
    q.spellcheck = false;
    qWrap.appendChild(q);
    form.appendChild(qWrap);
    const sWrap = el('div', 'os-field');
    sWrap.appendChild(el('label', 'setting-hint', 'Season'));
    const sInput = el('input', 'number-input');
    sInput.min = '1';
    sInput.placeholder = '—';
    if (player.episode && Number.isFinite(player.episode.season)) sInput.value = String(player.episode.season);
    sWrap.appendChild(sInput);
    const eWrap = el('div', 'os-field');
    eWrap.appendChild(el('label', 'setting-hint', 'Episode'));
    const eInput = el('input', 'number-input');
    eInput.min = '1';
    eInput.placeholder = '—';
    if (player.episode && Number.isFinite(player.episode.episode)) eInput.value = String(player.episode.episode);
    eWrap.appendChild(eInput);
    const lWrap = el('div', 'os-field os-wide');
    lWrap.appendChild(el('label', 'setting-hint', 'Languages (ISO 639-1, comma-separated)'));
    const lInput = el('input', 'text-input wide-input');
    lInput.type = 'text';
    lInput.value = (state.settings && state.settings.language) || 'en';
    lInput.autocomplete = 'off';
    lInput.spellcheck = false;
    lWrap.appendChild(lInput);
    form.append(sWrap, eWrap, lWrap);
    card.appendChild(form);

    const searchRow = el('div', 'os-actions');
    const searchBtn = el('button', 'btn btn-accent', 'Search');
    searchRow.appendChild(searchBtn);
    card.appendChild(searchRow);
    const results = el('div', 'os-results');
    card.appendChild(results);

    const runSearch = async () => {
      const query = q.value.trim();
      if (query.length < 2) { toast('Enter a title to search for.', 'error'); return; }
      searchBtn.disabled = true;
      searchBtn.textContent = 'Searching…';
      results.innerHTML = '';
      results.appendChild(el('div', 'loading-line', 'Contacting OpenSubtitles…'));
      try {
        const res = await api.openSubtitlesSearch({ query, season: sInput.value, episode: eInput.value, languages: lInput.value });
        results.innerHTML = '';
        if (!res || res.status !== 'ok') {
          results.appendChild(el('div', 'explore-status', (res && res.message) || 'Search failed — try again.'));
          return;
        }
        if (!res.results.length) {
          results.appendChild(el('div', 'explore-status', 'No subtitles matched that query.'));
          return;
        }
        for (const r of res.results) {
          const row = el('button', 'source-item os-row');
          const dl = Number.isFinite(r.downloads) ? r.downloads.toLocaleString() : '0';
          const rating = Number.isFinite(r.rating) ? (Math.round(r.rating * 10) / 10).toFixed(1) : '–';
          const hi = r.hearingImpaired ? ' · HI' : '';
          row.innerHTML = `<span class="link-kind">${escapeHtml((r.lang || '??').toUpperCase())}</span><span style="min-width:0"><strong>${escapeHtml(r.release || 'Subtitle')}</strong><small>${escapeHtml(rating)} ★ · ${escapeHtml(dl)} downloads${hi}${r.uploader ? ` · ${escapeHtml(r.uploader)}` : ''}</small></span>`;
          row.title = 'Download and attach this subtitle';
          row.onclick = async () => {
            row.disabled = true;
            const sessionKey = player.progressKey; // pin the session this row was opened for
            try {
              const dlRes = await api.openSubtitlesDownload({ fileId: r.fileId });
              if (!dlRes || dlRes.status !== 'ok') { toast((dlRes && dlRes.message) || 'Download failed', 'error'); row.disabled = false; return; }
              close();
              if (player.progressKey !== sessionKey || $('#player-overlay').hidden) {
                // The user moved to another episode/title while the download ran — never attach it there.
                toast('Subtitle downloaded, but you left the episode — it was not attached.', 'info', 5000);
                return;
              }
              await registerExternalSubtitle({ name: dlRes.fileName, text: dlRes.text, source: 'OpenSubtitles' });
              toast('Subtitle attached', 'success');
            } catch (err) {
              toast((err && err.message) || 'Download failed', 'error');
              row.disabled = false;
            }
          };
          results.appendChild(row);
        }
      } catch (err) {
        results.innerHTML = '';
        results.appendChild(el('div', 'explore-status', (err && err.message) || 'Search failed — check your connection.'));
      } finally {
        searchBtn.disabled = false;
        searchBtn.textContent = 'Search';
      }
    };
    searchBtn.onclick = runSearch;
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runSearch(); } });
    requestAnimationFrame(() => q.focus());
  });
}

async function attachSource(link) {
  if (!link) return;
  const isNewSource = link !== player.current;
  setPlayerLoading(true);
  armStallWatchdog();
  player.current = link;
  const v = video;
  if (player.hls) { player.hls.destroy(); player.hls = null; }
  if (player.dash) { try { player.dash.destroy(); } catch { /* ignore */ } player.dash = null; }
  removeSubtitleTracks();
  v.removeAttribute('src');
  v.load();
  player.transcode = null;
  player.lastProbe = null;
  player.audioTracks = [];
  player.audioIndex = 0;
  player.reEncodeVideo = false;
  if (isNewSource) { player.transcodeAutoTried = false; player.seekRecoveryUsed = false; }
  player.transcodeAvailable = false;
  hideAudioMenu();
  renderAudioTrackButton();

  const headers = playerHeaders(link);

  // Pre-roll gate: decide + start the intro BEFORE any heavy probing. Stream
  // resolution proceeds in parallel behind the intro — never blocked by it.
  // Consuming the one-shot hand-off here keeps flag semantics identical to before.
  const oneShot = pendingFallbackResumeMs; pendingFallbackResumeMs = null;
  const resumeHintMs = await computeResumeHintMs(oneShot);
  maybeStartPreroll({ resumePositionMs: resumeHintMs, autoPlayNext: !!player.autoplayNext, retry: oneShot !== null || player.retryAttach === true, local: false });

  // ffmpeg sidecar: probe (cached) and route container/audio Chromium can't handle.
  const available = await transcodeAvailable();
  player.transcodeAvailable = !!available;
  const probe = available ? await probeWithBudget(link) : null;
  player.lastProbe = probe;
  player.audioTracks = probe && Array.isArray(probe.audioStreams) ? probe.audioStreams : [];
  player.audioIndex = 0;
  player.reEncodeVideo = !!(probe && probe.videoCodec && REENCODE_VIDEO_RE.test(String(probe.videoCodec)));
  const mode = available ? pickPlaybackMode(link.url, probe) : 'legacy';

  // Same hint the pre-roll gate used — consumed there, reused here so both agree on freshness.
  const resume = resumeHintMs / 1000;

  // Resume positions must land on the requested second even on origins without byte
  // ranges — native Chromium silently ignores currentTime there. Re-attach through the
  // sidecar (the same path the FFMPEG engine seeks use) instead of dropping the resume.
  if (mode === 'transcode' || (resume > 0 && available)) {
    await restartTranscodeAt(resume);
    if (player.episode && state.settings?.skipIntroSeconds > 0 && resume <= 0 && player.transcode) {
      restartTranscodeAt(state.settings.skipIntroSeconds); // intro skip rides on the -ss offset
    }
    return;
  }

  const src = await mediaUrl(link.url, headers);
  applyMediaCrossOrigin(src);
  const isM3u8 = link.isM3u8 || /\.m3u8(\?|$)/i.test(link.url);
  const isDash = link.isDash || /\.mpd(\?|$)/i.test(link.url);
  let engine = 'native';
  if (isM3u8 && window.Hls && Hls.isSupported()) {
    engine = 'hls.js';
    player.hls = new Hls({ maxBufferLength: 30, backBufferLength: 60 });
    player.hls.loadSource(src);
    player.hls.attachMedia(v);
    player.hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (data && data.fatal) handleFatalPlayback();
    });
  } else if (isDash && window.dashjs) {
    engine = 'dash.js';
    player.dash = window.dashjs.MediaPlayer().create();
    player.dash.initialize(v, src, true);
    try { player.dash.on('error', () => handleFatalPlayback()); } catch { /* dash event name may differ across versions */ }
  } else {
    v.src = src;
  }
  $('#pc-engine').textContent = engine;
  silenceWatchReset();
  ensureAudioProbe().catch(() => { /* analyser is optional — playback never depends on it */ });

  if (resume > 0 || (state.settings?.skipIntroSeconds > 0 && player.episode)) {
    const kick = () => {
      v.currentTime = resume > 0 ? resume : state.settings.skipIntroSeconds;
      v.removeEventListener('loadedmetadata', kick);
    };
    v.addEventListener('loadedmetadata', kick);
  }
  renderPlayerSources();
  syncSubtitleTracks(); // attachSource wiped tracks — restore the user's subtitle
  startMainPlaybackOrDefer(); // defers behind an active pre-roll intro — never overlapping audio
}

/** Full player teardown — pause, destroy engines, drop the src, hide the overlay, reset state. */
async function teardownPlayerMedia() {
  teardownPreroll({ silent: true }); // idempotent — closePlayer usually got here first
  await video.pause();
  if (player.hls) { player.hls.destroy(); player.hls = null; }
  if (player.dash) { try { player.dash.destroy(); } catch { /* ignore */ } player.dash = null; }
  video.removeAttribute('src');
  video.load();
  removeSubtitleTracks();
  $('#player-overlay').hidden = true;
  player.transcode = null;
  player.lastProbe = null;
  player.audioTracks = [];
  player.audioIndex = 0;
  player.reEncodeVideo = false;
  hideAudioMenu();
  renderAudioTrackButton();
  player.activeSubtitle = null;
  player.subtitleOffsetSec = 0;
  player.transcodeAutoTried = false;
  player.seekRecoveryUsed = false;
  player.transcodeAvailable = false;
  silenceWatchStop();
  clearSkipListener();
  $('#pc-skip').hidden = true;
  player.skipSegments = [];
  player.activeSkipSegment = null;
  document.exitFullscreen?.().catch(() => {});
}

async function closePlayer() {
  // The overlay is about to stop rendering; the dialog/toast roots must not be trapped inside it.
  teardownPreroll({ silent: true }); // never force playback when the user leaves or hands off to PiP
  try { setOverlayLayersParked(false); } catch { /* fullscreenchange will move them back */ }
  try { syncFullscreenButton(false); } catch { /* re-confirmed on fullscreenchange */ }
  if ($('#player-overlay').hidden && !pipActiveNow()) return;
  clearStallWatchdog();
  setPlayerLoading(false);
  saveProgressNow();
  if (pipActiveNow()) {
    // Keep the media alive in the PiP window instead of tearing it down — the
    // teardown happens only when the user explicitly closes the PiP window (see the PiP block).
    document.exitFullscreen?.().catch(() => {});
    $('#player-overlay').hidden = true;
    player.pipHold = true;
    toast('Still playing in Picture in Picture — close the floating player to stop.', 'info');
    return;
  }
  await teardownPlayerMedia();
}

function saveProgressNow() {
  if (!player.progressKey) return;
  const dur = absoluteDurationSec();
  if (!Number.isFinite(dur) || dur <= 0) return;
  const positionMs = Math.floor(absoluteCurrentSec() * 1000);
  const durationMs = Math.floor(dur * 1000);
  if (positionMs > 3000) {
    api.progress.set(player.progressKey, positionMs, durationMs).catch((err) => console.warn('[progress] save failed', err));
  } else {
    // Seeking back to (near) zero and closing means "start over" — clear any stale
    // record, otherwise the next open resumes from an abandoned position.
    api.progress.clear(player.progressKey).catch((err) => console.warn('[progress] clear failed', err));
  }
}

function setPlayIcon(isPlaying) {
  // SVG elements are not HTMLElements: `.hidden = x` does NOT reflect to the
  // [hidden] attribute (our CSS rule), so toggle the attribute explicitly.
  $('.ic-play', $('#pc-play')).toggleAttribute('hidden', isPlaying);
  $('.ic-pause', $('#pc-play')).toggleAttribute('hidden', !isPlaying);
}

function pokeHud() {
  const overlay = $('#player-overlay');
  overlay.classList.remove('hud-hidden');
  clearTimeout(player.hideTimer);
  if (!video.paused) {
    player.hideTimer = setTimeout(() => overlay.classList.add('hud-hidden'), 3200);
  }
}

/* player control wiring */
const overlay = $('#player-overlay');
overlay.addEventListener('mousemove', pokeHud);
overlay.addEventListener('click', (e) => {
  if (e.target !== overlay) return;
  // With the HUD hidden the controls are pointer-events:none — a click (e.g. on the
  // back button's spot) used to land on the overlay and toggle play/pause, which is
  // why the back button "sometimes didn't work". First click wakes the HUD instead.
  if (overlay.classList.contains('hud-hidden')) { pokeHud(); return; }
  togglePlay();
});
$('#player-back').addEventListener('click', closePlayer);
$('#pc-fullscreen').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else overlay.requestFullscreen?.();
  syncOverlayLayers();
});
/* Fullscreen puts #player-overlay in the browser top layer — body-level fixed chrome would
   render UNDER it regardless of z-index, so update prompts, subtitle dialogs and toasts
   would be invisible (and an invisible modal would own the keyboard). While fullscreen is
   active the shared toast/modal roots are parked inside the overlay; they travel back to
   the body when fullscreen ends. Fullscreen is driven by the button, and by F/F11. Esc lands
   in fullscreenchange when the OS exits fullscreen. */
const toastRootEl = $('#toast-root');
const modalRootEl = $('#modal-root');
let overlayLayersInside = false;
function setOverlayLayersParked(parked) {
  const el = $('#player-overlay');
  if (parked === overlayLayersInside || !toastRootEl || !modalRootEl || !el) return;
  if (parked) {
    el.appendChild(toastRootEl);
    el.appendChild(modalRootEl);
  } else {
    document.body.appendChild(toastRootEl);
    document.body.appendChild(modalRootEl);
  }
  overlayLayersInside = parked;
}
/** Swap the fullscreen button's icon + accessible name to match fullscreen state. */
const pcFullscreenBtn = () => $('#pc-fullscreen');
const fsIconEnter = () => $('#pc-fullscreen-enter');
const fsIconExit = () => $('#pc-fullscreen-exit');
function syncFullscreenButton(isFullscreen) {
  const btn = pcFullscreenBtn();
  if (!btn) return;
  btn.setAttribute('aria-label', isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen');
  btn.title = isFullscreen ? 'Exit fullscreen' : 'Fullscreen';
  const enter = fsIconEnter();
  const exit = fsIconExit();
  if (enter) enter.hidden = isFullscreen;
  if (exit) exit.hidden = !isFullscreen;
}
function syncOverlayLayers() {
  const fs = document.fullscreenElement === $('#player-overlay');
  setOverlayLayersParked(fs);
  syncFullscreenButton(fs);
}
document.addEventListener('fullscreenchange', syncOverlayLayers);
syncFullscreenButton(false); // markup defaults, re-asserted in case of drift
/* Picture in picture — keep the episode playing while browsing.
   Primary path is Document Picture-in-Picture (Chromium 116+, Electron ≥ 31): we own the
   DOM of the always-on-top window, so the timeline slider is wired to the same seek
   pipeline as the in-app player (absolute time → ffmpeg sidecar). Element PiP can't be
   seeked on this app's sources — the native scrubber writes video.currentTime directly,
   which no-Range origins silently drop, and the ffmpeg sidecar stream reports
   Infinity duration, which reads as a “live TV” timeline in the native PiP window.
   Closing the player while PiP is open keeps the video running in the floating window;
   the stream is torn down only when the user explicitly closes the PiP window (✕, Escape,
   the pc-pip toggle) — an outsider closing the window (window-level fullscreen, browser or
   OS) lands the user back in the in-app player instead of tearing the stream down. */
let pipWindow = null;      // Document PiP window while open (null for the element-PiP fallback)
let pipEls = null;         // HUD element refs inside the PiP document
let pipUserClosed = false; // true when the user explicitly closes PiP (✕ button, Escape, pc-pip toggle)
const docPipSupported = !!(window.documentPictureInPicture && typeof window.documentPictureInPicture.requestWindow === 'function');
const elemPipSupported = !!(document.pictureInPictureEnabled && typeof video.requestPictureInPicture === 'function');
const pipBtn = $('#pc-pip');
const pipActiveNow = () => !!pipWindow || document.pictureInPictureElement === video;
const PIP_PLAY_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const PIP_PAUSE_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>';
const PIP_BACK_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M14 5h5v5M19 5l-7 7M10 19H5v-5M5 19l7-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const PIP_CLOSE_SVG = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
function syncPip(active) { pipBtn.classList.toggle('active', !!active); pipBtn.setAttribute('aria-pressed', active ? 'true' : 'false'); }
function pipHudTitle() { const ep = player.episode ? ` · ${episodeSummary(player.episode)}` : ''; return `${player.title || 'Now playing'}${ep}`; }
function restoreVideoFromPip() {
  const overlayEl = $('#player-overlay');
  if (video.parentElement !== overlayEl) overlayEl.insertBefore(video, overlayEl.firstChild);
}
/** Land the user back in the in-app player after the floating window is gone (browser/OS
 *  kill, window-level fullscreen, or F/F11 from outside the player). Restores the video and
 *  re-shows the overlay — it never tears the stream down. */
function restorePlayerFromPip({ fullscreen = false, toastIt = true } = {}) {
  restoreVideoFromPip();
  player.pipHold = false;
  const overlay = $('#player-overlay');
  if (overlay) overlay.hidden = false;
  if (toastIt) toast('Back in the player.', 'info');
  if (fullscreen && overlay && overlay.requestFullscreen) overlay.requestFullscreen().catch(() => {});
}
/* Subtitles in Document PiP: native text-track cues do not reliably paint inside the PiP window,
   so the PiP shell carries a mirror overlay fed from the video's active TextTrack cues. While
   PiP is open the showing tracks are flipped to 'hidden' — hidden tracks still process cues
   (activeCues stays populated) but never paint — so the user sees exactly one subtitle either way.
   The element-PiP fallback is left on native cues (we don't own its DOM). */
const PIP_SUB_POLL_MS = 200;
let pipSubTimer = null;
let pipHiddenTracks = [];
function hideNativeCuesForPip() {
  pipHiddenTracks = [];
  try {
    const list = video.textTracks; if (!list) return;
    for (let i = 0; i < list.length; i += 1) {
      const t = list[i];
      if (t && t.mode === 'showing') {
        pipHiddenTracks.push({ track: t, prevMode: t.mode });
        try { t.mode = 'hidden'; } catch { /* leave native rendering as-is for this track */ }
      }
    }
  } catch { /* textTracks unavailable — mirror simply finds nothing */ }
}
function restoreNativeCuesFromPip() {
  const stash = pipHiddenTracks;
  pipHiddenTracks = [];
  for (const { track, prevMode } of stash) {
    try { track.mode = prevMode; } catch { /* track may be detached already — harmless */ }
  }
}
function collectPipCueText() {
  try {
    const list = video.textTracks; if (!list) return '';
    const parts = [];
    for (let i = 0; i < list.length; i += 1) {
      const t = list[i];
      if (!t || (t.mode !== 'hidden' && t.mode !== 'showing')) continue; // 'hidden' = ours (muted native)
      const cues = t.activeCues; if (!cues) continue;
      for (let j = 0; j < cues.length; j += 1) {
        const txt = cues[j] && cues[j].text;
        if (txt) parts.push(String(txt));
      }
    }
    return parts.join('\n').replace(/<[^>]*>/g, '').trim();
  } catch { return ''; }
}
function startPipSubtitleMirror() {
  stopPipSubtitleMirror();
  const render = () => {
    const subsEl = pipEls && pipEls.subs;
    if (!subsEl) return;
    let text = '';
    try { text = collectPipCueText(); } catch { text = ''; }
    const doc = subsEl.ownerDocument;
    if (text) {
      let span = subsEl.firstElementChild;
      if (!span) { span = doc.createElement('span'); subsEl.appendChild(span); }
      if (span.textContent !== text) span.textContent = text;
      subsEl.style.display = 'block';
    } else {
      subsEl.style.display = 'none';
    }
  };
  render();
  pipSubTimer = setInterval(render, PIP_SUB_POLL_MS);
}
function stopPipSubtitleMirror() {
  if (pipSubTimer) { clearInterval(pipSubTimer); pipSubTimer = null; }
}
function updatePipHud() {
  if (!pipEls) return;
  const dur = absoluteDurationSec();
  const cur = absoluteCurrentSec();
  const finite = Number.isFinite(dur) && dur > 0;
  pipEls.time.textContent = finite ? `${fmtTime(cur)} / ${fmtTime(dur)}` : `${fmtTime(cur)} · LIVE`;
  pipEls.seek.disabled = !finite;
  if (finite) {
    pipEls.seek.value = String(Math.round(Math.min(1, Math.max(0, cur / dur)) * 1000));
  }
  pipEls.playBtn.innerHTML = video.paused ? PIP_PLAY_SVG : PIP_PAUSE_SVG;
}
function buildPipHud(doc) {
  const style = doc.createElement('style');
  style.textContent = [
    'html,body{margin:0;height:100%;background:#050505;overflow:hidden}',
    '#pip-shell{position:fixed;inset:0;font:12px system-ui,-apple-system,sans-serif}',
    '#pip-video-slot{position:absolute;inset:0;cursor:pointer}',
    '#pip-video-slot video{width:100%;height:100%;object-fit:contain;background:#050505;display:block}',
    '#pip-top{position:absolute;top:0;left:0;right:0;padding:8px 10px 20px;background:linear-gradient(rgba(0,0,0,.75),transparent);color:#f5f5f5;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}',
    '#pip-hud{position:absolute;bottom:0;left:0;right:0;display:flex;align-items:center;gap:8px;padding:6px 10px 8px;background:linear-gradient(transparent,rgba(0,0,0,.8));color:#fff}',
    '#pip-hud button{background:none;border:0;color:#fff;opacity:.92;padding:3px;cursor:pointer;display:flex;border-radius:6px}',
    '#pip-hud button:hover{opacity:1;background:rgba(255,255,255,.12)}',
    '#pip-time{font-size:11px;min-width:78px;text-align:center;color:#e5e5e5;font-variant-numeric:tabular-nums;white-space:nowrap}',
    '#pip-seek{flex:1;min-width:0;accent-color:#4ade80;cursor:pointer}',
    '#pip-seek:disabled{cursor:default;opacity:.35}',
    '#pip-subs{position:absolute;left:8px;right:8px;bottom:52px;display:none;text-align:center;pointer-events:none}',
    '#pip-subs span{display:inline;background:rgba(0,0,0,.72);color:#fff;padding:2px 8px;border-radius:4px;font-size:15px;line-height:1.45;white-space:pre-line;box-decoration-break:clone;-webkit-box-decoration-break:clone}',
  ].join('\n');
  doc.head.appendChild(style);
  const shell = doc.createElement('div'); shell.id = 'pip-shell';
  const slot = doc.createElement('div'); slot.id = 'pip-video-slot';
  const top = doc.createElement('div'); top.id = 'pip-top'; top.textContent = pipHudTitle();
  const hud = doc.createElement('div'); hud.id = 'pip-hud';
  const subs = doc.createElement('div'); subs.id = 'pip-subs'; subs.setAttribute('aria-hidden', 'true');
  const focusBtn = doc.createElement('button'); focusBtn.type = 'button';
  focusBtn.title = 'Back to app (keep PiP open)'; focusBtn.setAttribute('aria-label', 'Back to app'); focusBtn.innerHTML = PIP_BACK_SVG;
  const closeBtn = doc.createElement('button'); closeBtn.type = 'button';
  closeBtn.title = 'Close picture in picture'; closeBtn.setAttribute('aria-label', 'Close picture in picture'); closeBtn.innerHTML = PIP_CLOSE_SVG;
  const playBtn = doc.createElement('button'); playBtn.type = 'button';
  playBtn.title = 'Play or pause'; playBtn.setAttribute('aria-label', 'Play or pause');
  const time = doc.createElement('span'); time.id = 'pip-time';
  const seek = doc.createElement('input'); seek.id = 'pip-seek'; seek.type = 'range'; seek.min = '0'; seek.max = '1000'; seek.value = '0';
  seek.setAttribute('aria-label', 'Seek');
  hud.append(focusBtn, playBtn, time, seek, closeBtn);
  shell.append(slot, top, subs, hud);
  doc.body.appendChild(shell);
  slot.appendChild(video); // move the live element into the PiP window — media keeps playing
  playBtn.addEventListener('click', () => togglePlay());
  slot.addEventListener('click', () => togglePlay()); // click the picture to play/pause (slot dies with the window)
  seek.addEventListener('input', () => {
    const dur = absoluteDurationSec();
    if (Number.isFinite(dur) && dur > 0) time.textContent = `${fmtTime((Number(seek.value) / 1000) * dur)} / ${fmtTime(dur)}`;
  });
  seek.addEventListener('change', () => {
    const dur = absoluteDurationSec();
    if (Number.isFinite(dur) && dur > 0) { setPlayerLoading(true); seekToAbsolute((Number(seek.value) / 1000) * dur); }
  });
  focusBtn.addEventListener('click', () => {
    // Go back to the app; the PiP window stays open and keeps the media. The overlay
    // hides (like closing the player) so the app doesn't sit on an empty black frame;
    // the main process raises the app window since window.focus() from inside the PiP
    // document would focus the PiP window itself. Closing the player this way arms
    // pipHold — the teardown happens only when the user explicitly closes the PiP window.
    player.pipHold = true;
    $('#player-overlay').hidden = true;
    try {
      const raised = api.window.focusApp?.();
      if (raised && typeof raised.catch === 'function') raised.catch(() => { /* best effort */ });
    } catch { /* best effort */ }
    toast('Still playing in Picture in Picture — close the floating player to stop.', 'info');
  });
  closeBtn.addEventListener('click', () => {
    // Explicit close: returns the element to the overlay (or ends playback if the
    // overlay was already closed while PiP was holding the media).
    pipUserClosed = true;
    const w = pipWindow; if (w) w.close();
  });
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); pipUserClosed = true; if (pipWindow) pipWindow.close(); } });
  return { playBtn, time, seek, top, subs };
}
async function openDocumentPip() {
  const pip = await window.documentPictureInPicture.requestWindow({ width: 480, height: 270 });
  pipWindow = pip;
  pipEls = buildPipHud(pip.document);
  hideNativeCuesForPip(); // mute native painting — the mirror overlay renders instead
  startPipSubtitleMirror();
  pip.addEventListener('pagehide', () => {
    // Only an explicit close (✕ button, Escape, pc-pip toggle) ends the session.
    // Anything else — the browser/OS closing the floating window, a window-level
    // fullscreen — brings the media back into the in-app player instead of losing it.
    stopPipSubtitleMirror();
    restoreNativeCuesFromPip();
    const userClosed = pipUserClosed;
    pipUserClosed = false;
    restoreVideoFromPip();
    pipWindow = null;
    pipEls = null;
    syncPip(false);
    if (player.pipHold) {
      player.pipHold = false;
      if (userClosed) teardownPlayerMedia();
      else restorePlayerFromPip({ toastIt: true });
    }
  });
  syncPip(true);
  updatePipHud();
}
async function togglePip() {
  try {
    if (pipWindow) { pipUserClosed = true; pipWindow.close(); return; }
    if (document.pictureInPictureElement === video) { pipUserClosed = true; await document.exitPictureInPicture(); return; }
    if (docPipSupported) {
      try { await openDocumentPip(); return; } catch (err) { console.warn('[pip] document PiP failed — falling back to element PiP', err); }
    }
    if (elemPipSupported) {
      if (video.readyState < 1) { toast('Wait for the video to load, then try PiP again.', 'info'); return; }
      await video.requestPictureInPicture();
      return;
    }
    toast('Picture in picture is not available in this build.', 'info');
  } catch (err) {
    toast(`Picture in picture failed: ${(err && err.message) || err}`, 'error');
  }
}
if (!docPipSupported && !elemPipSupported) {
  pipBtn.hidden = true;
} else {
  pipBtn.addEventListener('click', () => { togglePip(); });
}
video.addEventListener('enterpictureinpicture', () => syncPip(true));
video.addEventListener('leavepictureinpicture', () => {
  syncPip(false);
  // Element-PiP fallback: explicit close tears the stream down; an unexpected leave
  // (e.g. fullscreen) lands in the player.
  const userClosed = pipUserClosed;
  pipUserClosed = false;
  if (player.pipHold) {
    player.pipHold = false;
    if (userClosed) teardownPlayerMedia();
    else restorePlayerFromPip({ toastIt: true });
  }
});
const SPEED_STEPS = [1, 1.25, 1.5, 2, 0.5];
let speedIndex = 0;
$('#pc-speed').addEventListener('click', () => {
  speedIndex = (speedIndex + 1) % SPEED_STEPS.length;
  video.playbackRate = SPEED_STEPS[speedIndex];
  $('#pc-speed').textContent = `${SPEED_STEPS[speedIndex]}×`;
});
$('#pc-download').addEventListener('click', async () => {
  const btn = $('#pc-download');
  if (btn.disabled) return;
  if (!player.current) { toast('Nothing playing.', 'info'); return; }
  const label = `${player.title}${player.episode ? ` ${episodeSummary(player.episode)}` : ''}`;
  btn.disabled = true;
  try {
    const ffmpegOk = await ffmpegAvailableNow();
    const direct = downloadCandidateLinks(player.links, ffmpegOk);
    const pool = direct.length ? direct : downloadCandidateLinks([player.current], ffmpegOk);
    if (!pool.length) {
      toast(ffmpegOk ? 'This title has no downloadable stream.' : 'No direct stream — HLS/DASH downloads need the bundled ffmpeg.', 'error');
      return;
    }
    const link = await pickDownloadLink(pool);
    if (!link) return;
    await queueDownload(link, label, player.provider, null);
  } finally { btn.disabled = false; }
});
$('#pc-audio').addEventListener('click', (e) => { e.stopPropagation(); toggleAudioMenu(); });
$('#pc-skip').addEventListener('click', () => {
  const seg = player.activeSkipSegment;
  if (!seg) return;
  player.skippedSkipSegments.add(seg.start);
  seekToAbsolute(seg.end);
  $('#pc-skip').hidden = true;
});

$('#player-panel-toggle').addEventListener('click', () => { $('#player-panel').hidden = !$('#player-panel').hidden; });
$('#pc-play').addEventListener('click', togglePlay);
function togglePlay() { if (video.paused) video.play().catch(() => { setPlayerLoading(false); setPlayIcon(!video.paused); }); else video.pause(); }

/* volume: bar + mute toggle, remembered across sessions (localStorage like the search scope) */
const VOLUME_KEY = 'cinelab.player.volume';
const MUTED_KEY = 'cinelab.player.muted';
const volumeInput = $('#pc-volume');
const muteBtn = $('#pc-mute');
const volIconOn = $('.ic-vol', muteBtn);
const volIconOff = $('.ic-mute', muteBtn);
const clamp01 = (v) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1));
const storedVolume = (() => { try { return parseFloat(localStorage.getItem(VOLUME_KEY)); } catch { return NaN; } })();
video.volume = clamp01(Number.isFinite(storedVolume) ? storedVolume : 1);
try { video.muted = localStorage.getItem(MUTED_KEY) === '1'; } catch { /* default unmuted */ }
function persistVolumeState() {
  try {
    localStorage.setItem(VOLUME_KEY, String(video.volume));
    localStorage.setItem(MUTED_KEY, video.muted ? '1' : '0');
  } catch { /* storage blocked — volume just won't persist */ }
}
function paintVolume() {
  const silent = video.muted || video.volume === 0;
  // SVG elements are not HTMLElements — reflect [hidden] explicitly (same constraint as setPlayIcon).
  volIconOn.toggleAttribute('hidden', silent);
  volIconOff.toggleAttribute('hidden', !silent);
  muteBtn.title = silent ? 'Unmute' : 'Mute';
  if (Number(volumeInput.value) !== video.volume) volumeInput.value = String(video.volume);
  volumeInput.setAttribute('aria-label', `Volume ${Math.round(video.volume * 100)}%`);
}
/* Last-audible level so the Unmute button can restore sound even when the slider sits at 0. */
let lastAudibleVolume = video.volume > 0 ? video.volume : 1;
video.addEventListener('volumechange', () => { if (video.volume > 0) lastAudibleVolume = video.volume; });
function toggleMute() {
  if (video.muted) {
    video.muted = false;
    if (video.volume === 0) video.volume = lastAudibleVolume;
  } else if (video.volume === 0) {
    // Slider at zero with the "Unmute" affordance up: restore sound instead of
    // merely flipping the mute flag (which changes nothing audible at volume 0).
    video.volume = lastAudibleVolume;
    video.muted = false;
  } else {
    video.muted = true;
  }
  persistVolumeState(); paintVolume();
}
muteBtn.addEventListener('click', toggleMute);
volumeInput.addEventListener('input', () => {
  const v = clamp01(parseFloat(volumeInput.value));
  video.volume = v;
  if (v > 0 && video.muted) video.muted = false;
  persistVolumeState();
  paintVolume();
});
video.addEventListener('volumechange', () => { persistVolumeState(); paintVolume(); });
paintVolume();

/* ── External player ─────────────────────────────────────────────────────
 * Escape hatch for streams whose audio (or container) Chromium cannot decode
 * (AC3 / E-AC3 / DTS on Linux, MKV anywhere). Opens the exact resolved URL in
 * the OS default handler — VLC or similar plays everything — with no headers,
 * so it works best for links that embed their token (api_key) in the URL. */
const externalBtn = $('#pc-external');
function openCurrentExternally() {
  const url = player.current && player.current.url ? player.current.url : null;
  if (!url) { toast('Nothing playing.', 'info'); return; }
  api.openExternal(url);
  toast('Opening in your system player…', 'info', 3000);
}
externalBtn.addEventListener('click', openCurrentExternally);

/* ── Silent-audio detection ───────────────────────────────────────────────
 * Some HLS remuxes ship h264 video Chromium happily decodes with an AC3/DTS
 * audio track it silently cannot. Nothing errors out; the video just plays
 * mute forever. We route the element through an analyser only AFTER the
 * AudioContext confirms it is running (wiring a suspended context would
 * silence playback outright). If the analyser sees peak-flatlined samples for
 * ~8 s of active playback while unmuted, we surface a dismissible banner
 * offering the external player. Detection never blocks or switches playback. */
const silenceBanner = $('#silence-banner');
const SILENT_PEAK = 4;         // time-domain byte samples sit at 128 ± deviation; <4 ≈ true silence
const SILENT_SAMPLES_REQUIRED = 8;
let audioProbe = null;         // singleton: createMediaElementSource may only be called once per element
let silentSamples = 0;
let silenceSnoozed = false;    // user dismissed the banner — stay quiet until the source changes

async function ensureAudioProbe() {
  if (audioProbe) { try { await audioProbe.ctx.resume(); } catch { /* leave as-is */ } return audioProbe.ctx.state === 'running' ? audioProbe : null; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    const ctx = new AC({ latencyHint: 'playback' });
    try { await ctx.resume(); } catch { /* blocked — fall through to the state check */ }
    if (ctx.state !== 'running') return null; // do NOT wire the graph: a suspended context would mute the video
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0;
    const tap = ctx.createMediaElementSource(video);
    const gain = ctx.createGain();
    tap.connect(analyser);
    analyser.connect(gain);
    gain.connect(ctx.destination);
    audioProbe = { ctx, analyser, tap, gain };
    return audioProbe;
  } catch {
    return null;
  }
}

function silenceWatchReset() {
  silentSamples = 0;
  silenceSnoozed = false;
  if (silenceBanner) silenceBanner.hidden = true;
}
function silenceWatchStop() {
  if (silenceBanner) silenceBanner.hidden = true;
}

let lastSilenceCheck = 0;
// timeupdate fires ~4x/s while playing — no timers needed (jsdom-safe, and zero cost while idle/paused).
video.addEventListener('timeupdate', () => {
  const now = Date.now();
  if (now - lastSilenceCheck < 900) return;
  lastSilenceCheck = now;
  if (!silenceBanner || silenceSnoozed) return;
  const overlayEl = $('#player-overlay');
  const active = overlayEl && !overlayEl.hidden
    && !video.paused && !video.ended && video.readyState >= 2
    && !video.muted && video.volume > 0;
  if (!active) { silentSamples = 0; return; }
  if (!audioProbe || audioProbe.ctx.state !== 'running') return; // analyser unavailable — stay quiet
  const buf = new Uint8Array(audioProbe.analyser.fftSize);
  audioProbe.analyser.getByteTimeDomainData(buf);
  let peak = 0;
  for (let i = 0; i < buf.length; i += 1) {
    const dev = Math.abs(buf[i] - 128);
    if (dev > peak) peak = dev;
  }
  if (peak >= SILENT_PEAK) {
    silentSamples = 0;
    if (!silenceBanner.hidden) silenceBanner.hidden = true;
    return;
  }
  silentSamples += 1;
  if (silentSamples >= SILENT_SAMPLES_REQUIRED && silenceBanner.hidden) {
    if (!player.transcode && !player.transcodeAutoTried) {
      // HLS (or mp4) with an undecodable audio track — restart the same source through the
      // sidecar at the current position instead of asking the user to notice a banner.
      player.transcodeAutoTried = true;
      const at = absoluteCurrentSec();
      toast('No sound on this stream — switching to the compatible audio track…', 'info', 4000);
      restartTranscodeAt(at);
      return;
    }
    silenceBanner.hidden = false;
  }
});

$('#silence-external').addEventListener('click', openCurrentExternally);
$('#silence-dismiss').addEventListener('click', () => { silenceBanner.hidden = true; silenceSnoozed = true; });

video.addEventListener('play', () => { setPlayIcon(true); pokeHud(); updatePipHud(); });
video.addEventListener('pause', () => { setPlayIcon(false); clearTimeout(player.hideTimer); overlay.classList.remove('hud-hidden'); saveProgressNow(); updatePipHud(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveProgressNow(); });
window.addEventListener('pagehide', saveProgressNow);
video.addEventListener('ended', () => {
  setPlayIcon(false);
  $('#pc-skip').hidden = true;
  saveProgressNow();
  scrobbleCurrent();
  if (state.settings?.autoplayNext && player.episode) playNextEpisode(true);
});
/* ═══════════ pre-roll intro ═══════════
   The cinelab ident plays once per fresh start on a pure-black cover while the
   main player resolves links, probes transcode needs and buffers behind it —
   resolution is NEVER blocked. Any failure (missing file, codec error, autoplay
   block, timeout) tears the intro down silently and content proceeds. */
const PREROLL_TIMEOUT_MS = 20000; // hard cap — an ident longer than this is treated as broken
const prerollEl = $('#preroll');
const prerollVideo = $('#preroll-video');
const prerollSkipBtn = $('#preroll-skip');

function prerollActive() { return !!prerollSession; }

/** Compute the resume position with the same rules attachSource uses (one-shot hand-off first, then saved progress). */
async function computeResumeHintMs(oneShot) {
  if (oneShot && oneShot > 20000) return oneShot;
  if (state.settings?.rememberPosition !== false) {
    try {
      const saved = await api.progress.get(player.progressKey);
      if (saved && saved.positionMs > 20000) return saved.positionMs;
    } catch { /* best effort — a failed progress read must never block playback */ }
  }
  return 0;
}

function teardownPreroll({ silent = false } = {}) {
  const session = prerollSession;
  if (!session) return;
  prerollSession = null;
  clearTimeout(session.safetyTimer);
  // Detach listeners first, then pause + drop the src — never leave audio or
  // a stray listener alive on the intro element.
  prerollVideo.removeEventListener('ended', session.onEnded);
  prerollVideo.removeEventListener('error', session.onError);
  prerollSkipBtn.removeEventListener('click', session.onSkipClick);
  prerollEl.removeEventListener('click', session.onContainerClick);
  document.removeEventListener('keydown', session.onKey, true);
  try { prerollVideo.muted = true; } catch { /* ignore */ } // never let the ident's audio outlive the overlay
  try { prerollVideo.pause(); } catch { /* ignore */ }
  prerollVideo.removeAttribute('src');
  try { prerollVideo.load(); } catch { /* ignore */ }
  prerollEl.hidden = true;
  const shouldStart = pendingMainPlayAfterPreroll;
  pendingMainPlayAfterPreroll = false;
  // Resolution outlasted the intro (or the intro failed): the main player may
  // have finished attaching while the intro was up — start it now. Exception:
  // silent teardown (player closed / PiP hand-off) must never force playback.
  if (!silent && shouldStart) {
    video.play().catch(() => { setPlayerLoading(false); setPlayIcon(!video.paused); });
  }
}

/** Gate the main player's play() behind an active pre-roll. Returns true when playback was deferred. */
function startMainPlaybackOrDefer() {
  if (prerollActive()) { pendingMainPlayAfterPreroll = true; return true; }
  video.play().catch(() => { setPlayerLoading(false); setPlayIcon(!video.paused); });
  return false;
}

/**
 * Start the pre-roll intro when this is a fresh, user-initiated playback and the
 * Settings toggle is on. Resolution/buffering proceeds in parallel either way —
 * this only covers the screen. Fails silent: any problem tears the intro down.
 */
function maybeStartPreroll({ resumePositionMs = 0, autoPlayNext = false, retry = false, local = false } = {}) {
  if (prerollActive()) return false;
  const enabled = state.settings?.playPreRollIntro !== false; // store default is true
  const decide = window.CinelabPrerollIntro && typeof window.CinelabPrerollIntro.shouldPlayPreRollIntro === 'function'
    ? window.CinelabPrerollIntro.shouldPlayPreRollIntro
    : (o) => o.enabled === true && !(Number(o.resumePositionMs) > 0) && o.autoPlayNext !== true && o.retry !== true;
  if (!decide({ enabled, resumePositionMs, autoPlayNext, retry, local })) return false;
  if (!prerollEl || !prerollVideo) return false;

  pendingMainPlayAfterPreroll = false;
  const session = {};
  session.onEnded = () => teardownPreroll();
  session.onError = () => teardownPreroll();
  session.onSkipClick = (e) => { if (e && e.stopPropagation) e.stopPropagation(); teardownPreroll(); };
  session.onContainerClick = () => teardownPreroll();
  session.onKey = (e) => {
    const k = e.key;
    if (k !== 'Escape' && k !== 'Enter' && k !== ' ' && k !== 'Spacebar') return;
    // An open modal owns the keyboard — let it have every key.
    const modalRoot = $('#modal-root');
    if (modalRoot && !modalRoot.hidden) return;
    // Focused interactive controls keep Space/Enter for their own activation
    // (the app's global shortcuts already yield to them) — Escape always skips.
    if (k !== 'Escape') {
      const t = e.target;
      const interactive = t && typeof t.closest === 'function' && t.closest('button, input, select, textarea, [role="button"], [role="slider"]');
      if (interactive) return;
    }
    e.preventDefault();
    e.stopPropagation();
    teardownPreroll();
  };
  session.safetyTimer = setTimeout(() => teardownPreroll(), PREROLL_TIMEOUT_MS);

  prerollSession = session; // set before wiring/playing so re-entrant events see it
  prerollVideo.addEventListener('ended', session.onEnded);
  prerollVideo.addEventListener('error', session.onError);
  prerollSkipBtn.addEventListener('click', session.onSkipClick);
  prerollEl.addEventListener('click', session.onContainerClick);
  document.addEventListener('keydown', session.onKey, true);
  prerollEl.hidden = false;
  // Unmuted by default — this start was user-gesture initiated and the ident carries a
  // stereo AAC track. Fallback chain: try unmuted → on rejection retry muted once → if
  // that also rejects, tear the intro down silently and proceed straight to content.
  prerollVideo.muted = false;
  prerollVideo.src = 'assets/cinelab_intro.mp4';
  const playUnmuted = prerollVideo.play();
  if (playUnmuted && typeof playUnmuted.catch === 'function') {
    playUnmuted.catch(() => {
      prerollVideo.muted = true;
      const playMuted = prerollVideo.play();
      if (playMuted && typeof playMuted.catch === 'function') playMuted.catch(() => teardownPreroll());
      else if (!playMuted) teardownPreroll(); // non-promise play(): treat as failed → content goes on
    });
  }
  return true;
}

function updateTimeHud() {
  // Belt and braces: the play/pause glyph is derived from video.paused — events
  // cover transitions, this covers any path that missed one (PiP close, stalls, etc.).
  setPlayIcon(!video.paused);
  const absDur = absoluteDurationSec();
  const dur = Number.isFinite(absDur) && absDur > 0 ? absDur : 0;
  const cur = absoluteCurrentSec();
  $('#pc-time').textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
  const seek = $('#seek');
  if (seek) {
    // Screen readers need live position + range; the fill width is invisible to them.
    const max = dur > 0 ? Math.floor(dur) : 0;
    seek.setAttribute('aria-valuemax', String(max));
    seek.setAttribute('aria-valuenow', String(dur > 0 ? Math.min(max, Math.max(0, Math.floor(cur))) : 0));
    seek.setAttribute('aria-valuetext', dur > 0 ? `${fmtTime(cur)} of ${fmtTime(dur)}` : 'Duration unknown');
  }
  if (dur > 0) {
    const frac = Math.min(1, cur / dur);
    $('#seek-fill').style.width = `${frac * 100}%`;
    $('#seek-knob').style.left = `${frac * 100}%`;
  } else if (seek) {
    // Unknown duration (live playlist / unparsed fMP4): keep the knob at 0 and the
    // track showing the buffered span — seeking needs the duration, so it stays off.
    $('#seek-fill').style.width = '0%';
    $('#seek-knob').style.left = '0%';
  }
  updatePipHud();
}

// Media-element truth: re-derive play/pause glyph from video.paused whenever media
// state might have shifted without a play/pause event (attachSource swaps, HLS stalls,
// autoplay-gesture rejection). Idempotent attribute toggle — safe to call anywhere.
const ICON_SYNC_EVENTS = ['ended', 'emptied', 'suspend', 'stalled', 'canplay', 'loadeddata'];
for (const ev of ICON_SYNC_EVENTS) video.addEventListener(ev, () => setPlayIcon(!video.paused));
video.addEventListener('timeupdate', () => {
  updateTimeHud();
  const now = Date.now();
  if (now - (player.lastSave || 0) > 5000) { player.lastSave = now; saveProgressNow(); }
  if (state.settings?.skipIntroOutro && player.skipSegments.length) updateSkipUi();
});
video.addEventListener('progress', () => {
  try {
    if (video.buffered.length && Number.isFinite(absoluteDurationSec()) && absoluteDurationSec() > 0) {
      const end = video.buffered.end(video.buffered.length - 1) + transcodeOffsetSec();
      $('#seek-buffer').style.width = `${Math.min(100, (end / absoluteDurationSec()) * 100)}%`;
    }
  } catch { /* ignore */ }
});
video.addEventListener('waiting', () => pokeHud());

const seekEl = $('#seek');
function seekFromEvent(e) {
  const rect = seekEl.getBoundingClientRect();
  const clientX = e.touches ? e.touches[0].clientX : e.clientX;
  const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const dur = absoluteDurationSec();
  if (Number.isFinite(dur) && dur > 0) seekToAbsolute(frac * dur);
  else toast('Seeking is unavailable because this stream has no detected duration.', 'info', 2200);
}
let seeking = false;
seekEl.addEventListener('pointerdown', (e) => { seeking = true; seekEl.setPointerCapture(e.pointerId); seekFromEvent(e); });
seekEl.addEventListener('pointermove', (e) => { if (seeking) seekFromEvent(e); });
seekEl.addEventListener('pointerup', () => { seeking = false; });
seekEl.addEventListener('pointercancel', () => { seeking = false; });
seekEl.addEventListener('lostpointercapture', () => { seeking = false; });
seekEl.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 30 : 5;
  if (e.key === 'ArrowLeft') { seekToAbsolute(absoluteCurrentSec() - step); updateTimeHud(); e.preventDefault(); e.stopPropagation(); }
  else if (e.key === 'ArrowRight') { seekToAbsolute(absoluteCurrentSec() + step); updateTimeHud(); e.preventDefault(); e.stopPropagation(); }
});

/* next episode helper (keyboard shortcut + autoplay on ended) */
async function playNextEpisode(fromAuto = false) {
  if (!player.episodeList.length || !player.episode) { if (!fromAuto) toast('No episode list for this title.', 'info'); return; }
  const idx = player.episodeList.findIndex((e) => (e.season ?? 1) === (player.episode.season ?? 1) && e.episode === player.episode.episode);
  const next = player.episodeList[idx + 1];
  if (!next) { if (!fromAuto) toast('This is the latest episode.', 'info'); return; }
  saveProgressNow();
  const d = await api.bridge.load(player.provider, player.detailUrl).catch(() => null);
  if (fromAuto) autoplayNextPending = true; // tell openPlayer this is the autoplay-next chain — no pre-roll intro (a manual Next press is user-initiated and may show it)
  await playEpisode(player.provider, player.detailUrl, d || { name: player.title, posterUrl: null, episodes: { None: player.episodeList } }, next, null);
}

/* playback keyboard shortcuts */
document.addEventListener('keydown', (e) => {
  if ($('#player-overlay').hidden) {
    // The player is minimized into the floating PiP window — F/F11 brings it back, in fullscreen.
    const k0 = (e.key || '').toLowerCase();
    const tag0 = (e.target && e.target.tagName) || '';
    if ((k0 === 'f' || k0 === 'f11') && player.pipHold && pipActiveNow() && $('#modal-root').hidden
        && !/INPUT|SELECT|TEXTAREA/.test(tag0)) {
      e.preventDefault();
      restorePlayerFromPip({ fullscreen: true, toastIt: false });
      const pip = pipWindow;
      if (pip) { try { pip.close(); } catch { /* pagehide already restored the video */ } }
      else if (document.pictureInPictureElement === video && document.exitPictureInPicture) {
        document.exitPictureInPicture().catch(() => {});
      }
    }
    return;
  }
  // A modal dialog owns the keyboard until it closes — never hijack keys behind it.
  if (!$('#modal-root').hidden) return;
  const tag = (e.target && e.target.tagName) || '';
  if (/INPUT|SELECT|TEXTAREA/.test(tag)) return;
  // Space activates the focused control natively (Mute, Fullscreen, …); don't steal it.
  const interactive = e.target && typeof e.target.closest === 'function'
    && e.target.closest('button, a[href], [role="button"], [role="slider"], [role="checkbox"], [role="switch"], [role="tab"], [role="menuitem"]');
  const k = e.key.toLowerCase();
  if (k === 'escape') { e.preventDefault(); closePlayer(); }
  else if (k === ' ' || k === 'k') { if (k === ' ' && interactive) return; e.preventDefault(); togglePlay(); }
  else if (k === 'f' || k === 'f11') { e.preventDefault(); $('#pc-fullscreen').click(); }
  else if (k === 'm') { e.preventDefault(); toggleMute(); }
  else if (k === 's') { e.preventDefault(); $('#player-panel').hidden = !$('#player-panel').hidden; }
  else if (k === 'n') { e.preventDefault(); playNextEpisode(); }
  else if (k === 'p') { e.preventDefault(); $('#pc-pip').click(); }
  else if (k === 'arrowleft' || k === 'j') { e.preventDefault(); seekToAbsolute(absoluteCurrentSec() - 5); }
  else if (k === 'arrowright' || k === 'l') { e.preventDefault(); seekToAbsolute(absoluteCurrentSec() + 5); }
});

async function refreshLibraryButton() {
  const btn = $('#pc-library');
  const key = `${player.provider}:${player.detailUrl}`;
  try {
    const list = await api.library.list();
    rememberLibraryList(list);
    const entry = list.find((e) => e.key === key && !e.hidden);
    setMembership(key, !!entry);
    btn.classList.toggle('active', !!entry);
    btn.setAttribute('aria-pressed', entry ? 'true' : 'false');
    player.inLibrary = !!entry;
  } catch {
    btn.setAttribute('aria-pressed', 'false');
  }
}
$('#pc-library').addEventListener('click', async () => {
  const libraryButton = $('#pc-library');
  if (libraryButton.disabled) return;
  libraryButton.disabled = true;
  const key = `${player.provider}:${player.detailUrl}`;
  const target = !player.inLibrary;
  player.inLibrary = target; // optimistic
  setMembership(key, target);
  $('#pc-library').classList.toggle('active', target);
  $('#pc-library').setAttribute('aria-pressed', target ? 'true' : 'false');
  try {
    if (!target) {
      await api.library.remove(key);
      toast('Removed from library');
    } else {
      await api.library.upsert({ key, provider: player.provider, url: player.detailUrl, name: player.title, posterUrl: null, type: null, hidden: false });
      toast('Added to library', 'success');
    }
  } catch {
    player.inLibrary = !target;
    setMembership(key, !target);
    $('#pc-library').classList.toggle('active', !target);
    $('#pc-library').setAttribute('aria-pressed', !target ? 'true' : 'false');
    toast('Library unavailable', 'error');
  } finally { libraryButton.disabled = false; }
});

/* Download quality picker — shown when the provider offers several direct
   (non-HLS) variants. Sorted best-first; closing the modal cancels. */
let ffmpegAvailabilityPromise = null;
/** Is the bundled ffmpeg on-device and usable for HLS/DASH remux jobs? Cached. */
function ffmpegAvailableNow() {
  if (ffmpegAvailabilityPromise === null) {
    ffmpegAvailabilityPromise = (typeof api.transcodeAvailable === 'function'
      ? api.transcodeAvailable().catch(() => false)
      : Promise.resolve(false));
  }
  return ffmpegAvailabilityPromise;
}
/** Every link that can be turned into a file: direct files always, HLS/DASH when
 *  (and only when) the bundled ffmpeg can remux them to MP4. Best quality first. */
function downloadCandidateLinks(links, ffmpegOk) {
  return (Array.isArray(links) ? links : [])
    .filter((l) => l && l.url && (ffmpegOk || (!l.isM3u8 && !l.isDash)))
    .sort((a, b) => (Number.isFinite(b.quality) ? b.quality : 0) - (Number.isFinite(a.quality) ? a.quality : 0));
}
function pickDownloadLink(filteredLinks) {
  const direct = Array.isArray(filteredLinks) ? filteredLinks : [];
  if (direct.length <= 1) return Promise.resolve(direct[0] || null);
  const hasRemux = direct.some((l) => l.isM3u8 || l.isDash);
  return new Promise((resolve) => {
    openModal((card, close) => {
      card.classList.add('source-picker');
      card.appendChild(el('h2', null, 'Choose quality'));
      card.appendChild(el('p', null, hasRemux
        ? 'Pick a quality — best first. HLS/DASH entries are remuxed to MP4 on-device (no re-encode). Closing this cancels the download.'
        : 'Pick a download quality — best first. Closing this cancels the download.'));
      const list = el('div', 'source-picker-list');
      for (const link of direct) {
        const row = el('button', 'source-picker-row');
        row.type = 'button';
        const q = Number.isFinite(link.quality) ? `${link.quality}p` : 'HD';
        const name = link.name || link.type || 'Source';
        row.appendChild(el('span', 'link-kind', q));
        const remuxKind = link.isM3u8 ? 'HLS' : link.isDash ? 'DASH' : null;
        if (remuxKind) {
          row.appendChild(el('span', 'link-kind m3u8', remuxKind));
          row.title = 'Remuxed to MP4 on-device (no re-encode)';
        }
        const mid = el('span', 'source-picker-name', name);
        row.appendChild(mid);
        row.appendChild(el('span', 'source-picker-stats', link.source || ''));
        row.onclick = () => { resolve(link); close(); };
        list.appendChild(row);
      }
      card.appendChild(list);
      const cancel = el('button', 'btn btn-ghost', 'Cancel');
      cancel.type = 'button';
      cancel.style.marginTop = '12px';
      cancel.onclick = () => { resolve(null); close(); };
      card.appendChild(cancel);
    }, () => resolve(null));
  });
}

/* ═══════════ collections (custom lists) ═══════════ */
async function collectionsList() {
  try {
    const list = (api.collections && await api.collections.list()) || [];
    state.collectionsCache = Array.isArray(list) ? list : [];
  } catch { state.collectionsCache = []; }
  return state.collectionsCache;
}
function libraryEntryPayload(provider, url, d) {
  return { key: `${provider}:${url}`, provider, url, name: d.name, posterUrl: d.posterUrl, posterHeaders: d.posterHeaders || null, type: d.type, hidden: false };
}
/** Find the visible library entry for a key, or null. */
async function findLibraryEntry(key) {
  try {
    const list = await api.library.list();
    return list.find((e) => e.key === key && !e.hidden) || null;
  } catch { return null; }
}
/** Set one collection id on a library entry to an explicit membership, creating the entry if needed. */
async function setEntryListMembership(key, entryLists, collectionId, on, d, provider, url) {
  const next = new Set(entryLists);
  if (on) next.add(collectionId); else next.delete(collectionId);
  const current = await findLibraryEntry(key);
  if (!current && next.size === 0) return next; // nothing to tag and no entry yet — stay out of the library
  if (!current) {
    await api.library.upsert(libraryEntryPayload(provider, url, d));
    try { rememberLibraryList(await api.library.list()); } catch { /* membership cache is best-effort */ }
  }
  await api.library.setLists(key, [...next]);
  return next;
}
async function openListsModal(provider, url, d) {
  const key = `${provider}:${url}`;
  let collections = [];
  let entry = null;
  try {
    collections = await collectionsList();
    entry = await findLibraryEntry(key);
  } catch (err) { toast('Library unavailable', 'error'); return; }
  const selected = new Set(Array.isArray(entry && entry.lists) ? entry.lists : []);
  openModal((card, close) => {
    card.classList.add('source-picker');
    card.appendChild(el('h2', null, 'Add to lists'));
    card.appendChild(el('p', null, 'Pick the collections for this title — it stays in your library either way.'));
    const listWrap = el('div', 'source-picker-list');
    const rowsById = new Map();
    const paintRow = (rec) => {
      const row = rowsById.get(rec.id);
      if (!row) return;
      const on = selected.has(rec.id);
      row.setAttribute('aria-pressed', on ? 'true' : 'false');
      row.querySelector('.list-check')?.classList.toggle('on', on);
    };
    const addRow = (rec) => {
      const row = el('button', 'source-picker-row list-toggle');
      row.type = 'button';
      row.setAttribute('aria-pressed', selected.has(rec.id) ? 'true' : 'false');
      const box = el('span', `list-check${selected.has(rec.id) ? ' on' : ''}`);
      box.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M4.5 12.5l5 5L19.5 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      row.appendChild(box);
      row.appendChild(el('span', 'source-picker-name', rec.name));
      rowsById.set(rec.id, row);
      row.onclick = async () => {
        if (row.disabled) return;
        row.disabled = true;
        try {
          const on = !selected.has(rec.id);
          const next = await setEntryListMembership(key, [...selected], rec.id, on, d, provider, url);
          selected.clear();
          for (const id of next) selected.add(id);
          paintRow(rec);
        } catch (err) {
          toast(`Couldn’t update the list — ${(err && err.message) || err}`, 'error');
        } finally { row.disabled = false; }
      };
      listWrap.appendChild(row);
      return row;
    };
    for (const rec of collections) addRow(rec);
    card.appendChild(listWrap);
    const newRow = el('div', 'lists-new-row');
    const input = document.createElement('input');
    input.className = 'text-input lists-new-input';
    input.placeholder = 'New list name…';
    input.maxLength = 60;
    input.autocomplete = 'off';
    input.spellcheck = false;
    const addBtn = el('button', 'btn btn-ghost btn-small', 'Create');
    addBtn.type = 'button';
    const createList = async () => {
      const name = input.value.trim();
      if (!name || addBtn.disabled) return;
      addBtn.disabled = true;
      try {
        const rec = await api.collections.create(name);
        if (rec) {
          const next = await setEntryListMembership(key, [...selected], rec.id, true, d, provider, url);
          selected.clear();
          for (const id of next) selected.add(id);
          if (!collections.some((c) => c.id === rec.id)) { collections.push(rec); addRow(rec); }
          else paintRow(rec);
          input.value = '';
          toast(`Added to “${rec.name}”`, 'success');
        }
      } catch (err) { toast(`Couldn’t create the list — ${(err && err.message) || err}`, 'error'); }
      finally { addBtn.disabled = false; }
    };
    addBtn.onclick = createList;
    input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); createList(); } });
    newRow.append(input, addBtn);
    card.appendChild(newRow);
    const done = el('button', 'btn btn-accent', 'Done');
    done.type = 'button';
    done.style.marginTop = '12px';
    done.onclick = () => close();
    card.appendChild(done);
  });
}

/* ═══════════ downloads ═══════════ */
async function downloadDetail(d, provider, url, button) {
  const kind = d.kind || 'unknown';
  if (kind === 'anime' || kind === 'tvseries') {
    const groups = flattenEpisodes(d);
    const all = groups.flatMap((g) => g.episodes);
    if (!all.length) { toast('No episodes to download.', 'error'); return; }
    const ep = all[0];
    button.disabled = true;
    try {
      const res = await api.bridge.loadLinks(provider, ep.data, ep.episode != null ? String(ep.episode) : null);
      const ffmpegOk = await ffmpegAvailableNow();
      const links = downloadCandidateLinks((res && res.links) || [], ffmpegOk);
      if (!links.length) {
        toast(ffmpegOk ? 'No downloadable stream found for this episode.' : 'No direct (non-HLS) stream — HLS/DASH needs the bundled ffmpeg.', 'error');
        return;
      }
      const best = await pickDownloadLink(links);
      if (!best) return;
      await queueDownload(best, `${d.name || 'episode'} ${episodeSummary(ep)}`, provider, button);
    } finally { button.disabled = false; }
    return;
  }
  const data = kind === 'torrent' ? (d.magnet || d.torrent) : d.dataUrl;
  if (!data) { toast('Nothing downloadable on this title.', 'error'); return; }
  button.disabled = true;
  try {
    const res = await api.bridge.loadLinks(provider, data, null);
    const ffmpegOk = await ffmpegAvailableNow();
    const links = downloadCandidateLinks((res && res.links) || [], ffmpegOk);
    if (!links.length) {
      toast(ffmpegOk ? 'No downloadable stream found to download.' : 'No direct (non-HLS) stream — HLS/DASH needs the bundled ffmpeg.', 'error');
      return;
    }
    const best = await pickDownloadLink(links);
    if (!best) return;
    await queueDownload(best, d.name || 'download', provider, button);
  } finally { button.disabled = false; }
}

/** Live progress for a queued download, shown right where it was picked (the
 *  “download prompt”). Mirrors the Downloads screen row so both stay consistent. */
function openDownloadProgressModal(jobId, displayName) {
  let detachDownloadListener = () => {};
  openModal((card, close) => {
    const title = el('h2', null, 'Downloading');
    card.appendChild(title);
    card.appendChild(el('p', null, displayName));
    const bar = el('div', 'download-bar');
    bar.style.marginTop = '4px';
    const fill = el('div');
    fill.style.width = '0%';
    bar.appendChild(fill);
    card.appendChild(bar);
    const label = el('div', 'setting-hint', 'Queued…');
    label.style.marginTop = '6px';
    card.appendChild(label);
    const hint = el('div', 'setting-hint', 'You can keep browsing — the download runs in the background.');
    hint.style.opacity = '.75';
    card.appendChild(hint);
    const actions = el('div', 'modal-actions');
    const retry = el('button', 'btn btn-ghost', 'Retry');
    retry.hidden = true;
    const folder = el('button', 'btn btn-ghost', 'Show in folder');
    folder.hidden = true;
    const play = el('button', 'btn btn-ghost', 'Play');
    play.hidden = true; // shown once the remux has written a playable fMP4 prefix
    const cancel = el('button', 'btn btn-ghost', 'Cancel download');
    const hide = el('button', 'btn btn-accent', 'Hide');
    actions.append(retry, folder, play, cancel, hide);
    card.appendChild(actions);
    let off = null;
    const detach = () => { try { if (off) off(); } catch { /* already detached */ } off = null; };
    detachDownloadListener = detach;
    retry.onclick = async () => {
      retry.disabled = true;
      try { await api.downloads.retry(jobId); } catch (err) { toast(`Couldn’t retry: ${(err && err.message) || err}`, 'error'); }
      retry.disabled = false;
      retry.hidden = true;
      title.textContent = 'Downloading';
    };
    folder.onclick = () => {
      try {
        // file path rides on the latest job snapshot
        if (current && current.filePath) api.showItemInFolder(current.filePath);
      } catch { /* best effort */ }
    };
    play.onclick = () => {
      const target = current;
      if (!target) return;
      close();
      playDownloadJob(target);
    };
    cancel.onclick = async () => {
      cancel.disabled = true;
      cancel.textContent = 'Cancelling…';
      try { await api.downloads.cancel(jobId); } catch { /* the row will settle it */ }
      toast('Download cancelled.', 'info', 2500);
      close();
    };
    hide.onclick = () => {
      if (hide.textContent === 'Hide') toast('Download runs in the background — see Downloads.', 'info', 2500);
      close();
    };
    let current = null;
    try {
      off = api.downloads.onUpdate((jobs) => {
        const list = Array.isArray(jobs) ? jobs : [];
        const job = list.find((j) => j && j.id === jobId);
        if (!job) return;
        current = job;
        play.hidden = !isDownloadJobPlayable(job);
        if (job.status === 'done') {
          title.textContent = 'Download complete';
          fill.style.width = '100%';
          const size = job.receivedBytes != null ? fmtBytes(job.receivedBytes) : '';
          label.textContent = size ? `${size} saved` : 'Saved';
          hint.hidden = true;
          cancel.hidden = true; retry.hidden = true; folder.hidden = false;
          play.hidden = !isDownloadJobPlayable(job);
          hide.textContent = 'Done';
          return;
        }
        if (job.status === 'error') {
          title.textContent = 'Download failed';
          label.textContent = job.error || 'Unknown error';
          hint.textContent = 'Transient network errors are retried automatically. This may still be recoverable — or retry now.';
          cancel.hidden = true; folder.hidden = true;
          retry.hidden = false;
          hide.textContent = 'Close';
          return;
        }
        title.textContent = job.status === 'queued' ? 'Queued' : 'Downloading';
        const pct = Number.isFinite(job.progress) ? Math.round(job.progress * 100) : 0;
        fill.style.width = `${pct}%`;
        const parts = [];
        if (pct > 0) parts.push(`${pct}%`);
        if (job.ffmpeg) parts.push('MP4 remux');
        if (job.receivedBytes != null) parts.push(fmtBytes(job.receivedBytes));
        if (job.totalBytes) parts.push(`of ${fmtBytes(job.totalBytes)}`);
        label.textContent = parts.join(' · ') || 'Starting…';
      });
    } catch { /* the Downloads screen still shows live progress */ }
  }, () => detachDownloadListener());
}

async function queueDownload(link, label, provider, button) {
  try {
    const headers = playerHeaders(link);
    const remux = !!(link.isM3u8 || link.isDash);
    const name = sanitizeName(`${label}${remux ? '.mp4' : extFromUrl(link.url)}`);
    const job = await api.downloads.enqueue({
      url: link.url,
      name,
      headers,
      referer: link.referer || undefined,
      proxyBase: null,
      provider,
      ffmpeg: remux || undefined,
    });
    // Stay in the download prompt and show live progress — the user asked for a
    // percentage readout right where the download is started.
    if (job && job.id) openDownloadProgressModal(job.id, name);
    else toast(remux ? 'Added to downloads — HLS/DASH will be remuxed to MP4' : 'Added to downloads', 'success');
  } catch (err) {
    toast(`Couldn’t queue download: ${err.message || err}`, 'error');
  }
}
const sanitizeName = (name) => String(name).replace(/[\\/:*?"<>|]/g, '_').slice(0, 180);
function extFromUrl(url) {
  try {
    const path = new URL(url).pathname;
    const m = /\.(mp4|mkv|webm|m4a|mp3|flac|aac|mov|zip|apk)(\?|$)/i.exec(path);
    return m ? `.${m[1].toLowerCase()}` : '.mp4';
  } catch { return '.mp4'; }
}

/* ═══════════ LIBRARY screen ═══════════ */
async function renderLibrary() {
  await renderContinueBlock($('#library-continue'));
  const host = $('#library-bookmarks');
  const chipsHost = $('#library-collections');
  const clearBtn = $('#library-clear');
  host.innerHTML = '';
  chipsHost.innerHTML = '';
  const items = withoutAdultItems(await api.library.list()).filter((e) => !e.hidden);
  const collections = await collectionsList();
  // Resolve the active filter; fall back to "All" when the list disappeared.
  let filter = state.libraryListFilter || 'all';
  if (filter !== 'all' && !collections.some((c) => c.id === filter)) filter = 'all';
  state.libraryListFilter = filter;
  const activeCollection = filter === 'all' ? null : collections.find((c) => c.id === filter) || null;

  const mkChip = (label, id, active) => {
    const chip = el('button', `collection-chip${active ? ' active' : ''}`);
    chip.type = 'button';
    chip.textContent = label;
    chip.title = id === 'all' ? 'Show everything in your library' : `Show only titles in “${label}”`;
    chip.setAttribute('aria-pressed', active ? 'true' : 'false');
    chip.addEventListener('click', () => { state.libraryListFilter = id; renderLibrary(); });
    chipsHost.appendChild(chip);
    return chip;
  };
  mkChip('All', 'all', filter === 'all');
  for (const rec of collections) mkChip(rec.name, rec.id, filter === rec.id);
  const newChip = el('button', 'collection-chip collection-new', '+ New list');
  newChip.type = 'button';
  newChip.title = 'Create a custom list';
  newChip.addEventListener('click', async () => {
    const name = await nameModal({ title: 'New list', label: 'List name', placeholder: 'e.g. Marvel, Weekend watch…', confirmLabel: 'Create' });
    if (!name) return;
    try {
      const rec = await api.collections.create(name);
      if (rec) state.libraryListFilter = rec.id;
      renderLibrary();
    } catch (err) { toast(`Couldn’t create the list — ${(err && err.message) || err}`, 'error'); }
  });
  chipsHost.appendChild(newChip);

  if (activeCollection) {
    const manage = el('div', 'collection-manage');
    const rename = el('button', 'btn btn-ghost btn-small', 'Rename list');
    rename.type = 'button';
    rename.onclick = async () => {
      const name = await nameModal({ title: 'Rename list', label: 'List name', initial: activeCollection.name, confirmLabel: 'Rename' });
      if (!name || name === activeCollection.name) return;
      try {
        const rec = await api.collections.rename(activeCollection.id, name);
        if (!rec) toast('That name is taken — pick a different one.', 'error');
        renderLibrary();
      } catch (err) { toast(`Couldn’t rename — ${(err && err.message) || err}`, 'error'); }
    };
    const del = el('button', 'btn btn-ghost btn-small collection-delete', 'Delete list');
    del.type = 'button';
    del.onclick = async () => {
      const ok = await confirmModal('Delete list', `Remove “${activeCollection.name}”? Titles in it stay in your library.`, 'Delete list', true);
      if (!ok) return;
      try {
        await api.collections.remove(activeCollection.id);
        if (state.libraryListFilter === activeCollection.id) state.libraryListFilter = 'all';
        toast('List deleted');
        renderLibrary();
      } catch (err) { toast(`Couldn’t delete — ${(err && err.message) || err}`, 'error'); }
    };
    manage.append(rename, del);
    chipsHost.appendChild(manage);
  }

  const visible = activeCollection
    ? items.filter((e) => Array.isArray(e.lists) && e.lists.includes(activeCollection.id))
    : items;
  const emptyEl = $('#library-empty');
  const emptyTitle = $('#library-empty-title');
  const emptyText = $('#library-empty-text');
  emptyEl.hidden = visible.length > 0;
  clearBtn.hidden = items.length === 0;
  if (!visible.length) {
    if (items.length === 0) {
      if (emptyTitle) emptyTitle.textContent = 'Your library is empty';
      if (emptyText) emptyText.textContent = 'Open any title and press “Add to library” — or just start playing something.';
    } else {
      if (emptyTitle) emptyTitle.textContent = 'Nothing in this list yet';
      if (emptyText) emptyText.textContent = 'Open any title, press “Lists” and tick this list — it will show up here.';
    }
  }
  if (visible.length) {
    const title = el('div', 'section-row-title', activeCollection ? activeCollection.name : 'Bookmarks');
    title.style.marginBottom = '10px';
    host.appendChild(title);
    const grid = el('div', 'library-row');
    for (const item of visible) {
      const card = posterCardNode({ name: item.name, url: item.url, posterUrl: item.posterUrl, posterHeaders: item.posterHeaders || null, type: item.type }, item.provider);
      const removeBtn = el('button', 'poster-remove', '×');
      removeBtn.type = 'button';
      removeBtn.title = 'Remove from library';
      removeBtn.setAttribute('aria-label', `Remove ${item.name || 'title'} from library`);
      removeBtn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        try {
          await api.library.remove(`${item.provider}:${item.url}`);
          toast('Removed from library');
        } catch {
          toast('Couldn’t remove it — try again.', 'error');
        }
        renderLibrary();
      });
      card.appendChild(removeBtn);
      grid.appendChild(card);
    }
    host.appendChild(grid);
  }
}
$('#library-clear').addEventListener('click', async () => {
  const ok = await confirmModal('Clear library', 'Remove all saved titles from your library? This does not delete files.', 'Clear library', true);
  if (ok) { await api.library.clear(); toast('Library cleared'); renderLibrary(); }
});

/* ═══════════ DOWNLOADS screen ═══════════ */
const downloadRowNodes = new Map(); // job.id → { node, signature, pill, detail, fill }
/** A download is playable in-app when it is finished, or when it is an
 *  ffmpeg/fMP4 remux that has written at least a few hundred KB — the growing
 *  .part is a valid fMP4 prefix while the remux is still running. */
function isDownloadJobPlayable(job) {
  if (!job || !job.filePath) return false;
  if (job.status === 'done') return true;
  if (job.ffmpeg !== true) return false; // pre-sized direct-download .part files are not playable
  return ['downloading', 'interrupted', 'error', 'cancelled'].includes(job.status)
    && (job.receivedBytes || 0) > 256 * 1024;
}

/**
 * Play a finished download, routing through the ffmpeg sidecar when the file needs it.
 * Chromium cannot demux MKV-class containers or decode AC3/DTS/HEVC-class media — before
 * handing a local file to <video>, probe it (the sidecar IPC now accepts absolute paths
 * inside the downloads folder) and let pickPlaybackMode decide. The sidecar input seeking
 * on local files is fast and exact, so the seek bar and the ffmpeg re-encode-on-seek
 * pipeline work unchanged.
 */
async function playLocalDownload(job) {
  const target = job.filePath;
  let probe = null;
  let mode = 'legacy';
  try {
    const res = await api.transcodeProbe(target, {});
    probe = res && !res.error ? res : null;
  } catch { probe = null; }
  try {
    const available = api.transcodeAvailable ? await api.transcodeAvailable() : false;
    mode = available ? pickPlaybackMode(target, probe) : 'legacy';
  } catch { mode = 'legacy'; }
  if (mode === 'transcode') {
    openLocalTranscoded(job, target, probe);
    return;
  }
  let url = null;
  try { url = await api.localMediaUrl(target); } catch { url = null; }
  if (!url) { toast('This file is no longer on disk.', 'error'); return; }
  openLocalMedia(url, { title: job.name || 'Download', subtitle: 'Downloaded file' });
}

/** Local-file flavour of the streaming transcode path — same sidecar, same seek/offset model. */
async function openLocalTranscoded(job, target, probe) {
  if (!$('#player-overlay').hidden || pipActiveNow()) await closePlayer();
  if (player.hls) { try { player.hls.destroy(); } catch { /* ignore */ } player.hls = null; }
  if (player.dash) { try { player.dash.destroy(); } catch { /* ignore */ } player.dash = null; }
  removeSubtitleTracks();
  player.activeSubtitle = null;
  player.subtitleOffsetSec = 0;
  player.provider = 'local';
  player.detailUrl = null;
  player.data = null;
  player.episode = null;
  player.episodeList = [];
  player.skipSegments = [];
  player.skippedSkipSegments = new Set();
  player.activeSkipSegment = null;
  clearSkipListener();
  player.failureHandled = true; // never source-hop a local file
  player.links = [];
  player.subtitles = [];
  player.title = job.name || 'Download';
  player.subtitle = 'Local file · on-the-fly transcode (ffmpeg)';
  player.entry = null;
  player.progressKey = null;
  player.current = { url: target, headers: {} }; // local input — the sidecar drops HTTP headers for local files
  player.transcode = null;
  player.transcodeAvailable = true;
  player.reEncodeVideo = !!(probe && probe.videoCodec && REENCODE_VIDEO_RE.test(String(probe.videoCodec)));
  player.audioIndex = 0;
  player.sources = [];
  player.lastSeekAt = 0;
  player.seekRecoveryUsed = false;
  player.seekErrorToastShown = false;
  player.lastProbe = probe || null;
  $('#pc-skip').hidden = true;
  $('#player-title').textContent = player.title;
  $('#player-subtitle').textContent = player.subtitle;
  $('#pc-engine').textContent = 'Local file · ffmpeg';
  $('#player-source-count').textContent = '';
  $('#player-panel-toggle').hidden = true;
  $('#player-panel').hidden = true;
  $('#pc-download').title = 'Download this stream';
  $('#player-overlay').hidden = false;
  maybeStartPreroll({ resumePositionMs: 0, autoPlayNext: false, retry: false, local: true }); // fresh local transcode may show the intro
  setPlayIcon(true);
  pokeHud();
  await restartTranscodeAt(0);
}

async function playDownloadJob(job) {
  if (job.status === 'done') return playLocalDownload(job);
  const target = `${job.filePath}.part`;
  let url = null;
  try { url = await api.localMediaUrl(target); } catch { url = null; }
  if (!url) {
    toast('Not enough of the file yet — try again in a moment.', 'error');
    return;
  }
  openLocalMedia(url, { title: job.name || 'Download', subtitle: 'Playing what’s downloaded so far' });
}

function downloadsSignature(job) { return `${job.status}|${job.filePath ? 'f' : ''}|${isDownloadJobPlayable(job) ? 'p' : ''}`; }
function downloadDetailText(job) {
  const parts = [];
  if (job.ffmpeg) parts.push('MP4 remux');
  const isActive = job.status === 'downloading' || job.status === 'queued';
  const pct = Number.isFinite(job.progress) ? Math.round(job.progress * 100) : null;
  if (isActive && pct != null && pct > 0) parts.push(`${pct}%`);
  if (job.receivedBytes != null) parts.push(fmtBytes(job.receivedBytes));
  if (job.totalBytes) parts.push(`of ${fmtBytes(job.totalBytes)}`);
  if (job.error) parts.push(job.error);
  return parts.join(' ');
}
let downloadsRendering = false;
let downloadsRenderQueued = false;
async function renderDownloads() {
  // Coalesce bursts: a download emits an update per chunk batch — do not stack
  // concurrent renders on top of each other (each awaits a list IPC round-trip).
  if (downloadsRendering) { downloadsRenderQueued = true; return; }
  downloadsRendering = true;
  try {
    const list = $('#downloads-list');
    const jobs = await api.downloads.list();
    const active = jobs.filter((j) => j.status === 'downloading' || j.status === 'queued').length;
    $('#downloads-sub').textContent = jobs.length ? `${jobs.length} job${jobs.length === 1 ? '' : 's'} · ${active} active` : 'Downloads stay on this device';
    $('#downloads-empty').hidden = jobs.length > 0;
    const seen = new Set();
    for (const job of jobs) {
      seen.add(job.id);
      const signature = downloadsSignature(job);
      let entry = downloadRowNodes.get(job.id);
      if (entry && entry.signature === signature) {
        entry.pill.textContent = job.status;
        entry.detail.textContent = downloadDetailText(job);
        entry.fill.style.width = `${Math.round((job.progress || 0) * 100)}%`;
      } else {
        if (entry) entry.node.remove();
        entry = buildDownloadRow(job);
        downloadRowNodes.set(job.id, entry);
      }
    }
    for (const [id, entry] of downloadRowNodes) {
      if (!seen.has(id)) { entry.node.remove(); downloadRowNodes.delete(id); }
    }
    // Re-append ONLY when the visible order actually changed — appendChild detaches and
    // re-inserts the node even at the same position, so the old unconditional re-append
    // tore every row out of the DOM on each progress tick and swallowed the cancel /
    // remove / retry clicks that landed mid-gesture.
    const desired = jobs.map((job) => downloadRowNodes.get(job.id).node);
    const current = [...list.children];
    const sameOrder = current.length === desired.length && current.every((n, i) => n === desired[i]);
    if (!sameOrder) for (const node of desired) list.appendChild(node);
  } finally {
    downloadsRendering = false;
    if (downloadsRenderQueued) { downloadsRenderQueued = false; renderDownloads(); }
  }
}
function buildDownloadRow(job) {
  const row = el('div', 'download-row');
  const icon = el('div', 'download-icon');
  icon.innerHTML = job.status === 'done'
    ? '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    : '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 4.5v10M8.4 11.1 12 14.7 15.6 11.1M4.8 15v2.6a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2V15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  row.appendChild(icon);

  const info = el('div', 'download-info');
  info.appendChild(el('div', 'download-name', job.name || 'Download'));
  const meta = el('div', 'download-meta');
  const pill = el('span', `status-pill ${job.status}`, job.status);
  meta.appendChild(pill);
  const detail = el('span', null, downloadDetailText(job));
  meta.appendChild(detail);
  info.appendChild(meta);
  const bar = el('div', 'download-bar');
  const fill = el('div');
  fill.style.width = `${Math.round((job.progress || 0) * 100)}%`;
  bar.appendChild(fill);
  info.appendChild(bar);
  row.appendChild(info);

  const actions = el('div', 'download-actions');
  if (job.status === 'downloading' || job.status === 'queued') {
    const cancel = iconButton('<svg viewBox="0 0 24 24" width="17" height="17"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>', 'Cancel download');
    cancel.type = 'button';
    cancel.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation();
      cancel.disabled = true;
      cancel.style.opacity = '0.5';
      cancel.title = 'Cancelling…';
      const restore = () => {
        cancel.disabled = false;
        cancel.style.opacity = '';
        cancel.title = 'Cancel download';
      };
      api.downloads.cancel(job.id).then((res) => {
        if (res && res.ok === false) {
          restore();
          toast('That download is no longer active — refreshing the list.', 'info');
        } else {
          toast('Download cancelled.', 'info', 2500);
        }
        renderDownloads(); // flip the pill immediately — don't wait on the update event
      }).catch((err) => {
        restore();
        toast(`Couldn’t cancel: ${(err && err.message) || err}`, 'error');
      });
    };
    actions.appendChild(cancel);
  } else {
    if (job.status === 'interrupted' || job.status === 'error' || job.status === 'cancelled') {
      const retry = iconButton('<svg viewBox="0 0 24 24" width="17" height="17"><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>', 'Retry download');
      retry.type = 'button';
      retry.onclick = async (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        if (retry.disabled) return;
        retry.disabled = true; retry.title = 'Retrying…';
        try { const res = await api.downloads.retry(job.id); if (res && res.ok === false) toast(res.error || 'Could not retry', 'error'); }
        catch (err) { toast(`Couldn’t retry: ${(err && err.message) || err}`, 'error'); }
        finally { if (retry.isConnected) { retry.disabled = false; retry.title = 'Retry download'; } }
      };
      actions.appendChild(retry);
    }
  }
  // Play / Remove / Show in folder apply to every status.
  if (isDownloadJobPlayable(job)) {
    const playing = job.status === 'downloading';
    const playBtn = iconButton('<svg viewBox="0 0 24 24" width="17" height="17"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>', playing ? 'Play what’s downloaded so far' : 'Play');
    playBtn.type = 'button';
    playBtn.onclick = (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      playDownloadJob(job);
    };
    actions.appendChild(playBtn);
  }
  const remove = iconButton('<svg viewBox="0 0 24 24" width="17" height="17"><path d="M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>', 'Remove from list');
  remove.type = 'button';
  remove.onclick = async (ev) => { ev.preventDefault(); ev.stopPropagation(); if (remove.disabled) return; remove.disabled = true; try { await api.downloads.remove(job.id, { deleteFile: false }); } catch (err) { toast(`Couldn’t remove: ${(err && err.message) || err}`, 'error'); if (remove.isConnected) remove.disabled = false; } };
  actions.appendChild(remove);
  if (job.filePath) {
    const show = iconButton('<svg viewBox="0 0 24 24" width="17" height="17"><path d="M3 8l2-3h5l2 2h9v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>', 'Show in folder');
    show.onclick = () => api.showItemInFolder(job.filePath);
    actions.appendChild(show);
  }
  row.appendChild(actions);
  return { node: row, signature: downloadsSignature(job), pill, detail, fill };
}
function iconButton(svg, title) {
  const btn = el('button', 'icon-btn');
  btn.type = 'button';
  btn.innerHTML = svg;
  btn.title = title;
  return btn;
}
let downloadsLive = false;
if (!downloadsLive) {
  downloadsLive = true;
  api.downloads.onUpdate(() => { if (!$('#screen-downloads').hidden) renderDownloads(); });
}

/* ═══════════ EXTENSIONS screen ═══════════ */
let discoverCache = [];

function extIconNode(iconUrl, name) {
  if (iconUrl && /^https?:\/\//i.test(iconUrl)) {
    const img = document.createElement('img');
    img.className = 'ext-icon';
    img.src = iconUrl;
    img.alt = '';
    img.loading = 'lazy';
    img.onerror = () => img.replaceWith(extIconNode(null, name));
    return img;
  }
  return el('div', 'ext-icon-fallback', (name || '?').trim().charAt(0).toUpperCase());
}

async function renderExtensions() {
  await refreshBridge();
  await renderInstalled();
  await renderCatalog();
  // Only (re)load discover data when its tab has data or first visit
  if (!discoverCache.length) renderDiscover(false);
}

async function renderInstalled() {
  const grid = $('#installed-grid');
  const empty = $('#installed-empty');
  const count = $('#installed-count');
  grid.innerHTML = '';
  const plugins = await api.plugins.list();
  const enabledCount = plugins.filter((p) => p.enabled).length;
  count.textContent = plugins.length ? `${plugins.length} installed · ${enabledCount} enabled` : '';
  empty.hidden = plugins.length > 0;
  $('#update-all').hidden = plugins.length === 0;
  for (const p of plugins) grid.appendChild(installedCard(p));
}

function installedCard(p) {
  const card = el('div', 'ext-card');
  const head = el('div', 'ext-card-head');
  head.appendChild(extIconNode(p.iconUrl, p.name));
  const meta = el('div', null);
  meta.style.minWidth = '0';
  meta.appendChild(el('div', 'ext-name', p.name || p.internalName));
  meta.appendChild(el('div', 'ext-sub', `v${p.version ?? '?'} · ${p.language || 'any'} · ${p.repoName || 'repository'}`));
  head.appendChild(meta);
  card.appendChild(head);
  card.appendChild(el('div', 'ext-desc', p.description || 'No description provided.'));
  const foot = el('div', 'ext-foot');
  const left = el('div', 'ext-foot-left');
  const toggle = el('label', 'switch');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = !!p.enabled;
  input.setAttribute('aria-label', `Enable ${p.name}`);
  input.onchange = async () => {
    try { await api.plugins.setEnabled(p.id, input.checked); }
    catch (err) { toast(`Couldn’t update: ${(err && err.message) || err}`, 'error'); renderInstalled(); return; }
    applyToBridgeInBackground();
    toast(input.checked ? `${p.name} enabled` : `${p.name} disabled`);
    renderInstalled();
    refreshBridge();
  };
  toggle.appendChild(input);
  toggle.appendChild(el('span', 'switch-track'));
  left.appendChild(toggle);
  const adultList = state.settings && Array.isArray(state.settings.adultExtensions) ? state.settings.adultExtensions : [];
  const adultOn = adultList.includes(p.internalName);
  const adultBtn = el('button', 'btn btn-small btn-ghost', adultOn ? 'Adult: on' : 'Adult: off');
  adultBtn.title = 'Treat this extension as adult content — hidden everywhere unless “Show adult content” is on in Settings';
  adultBtn.setAttribute('aria-pressed', String(adultOn));
  adultBtn.onclick = async () => {
    const cur = new Set(adultList);
    if (cur.has(p.internalName)) cur.delete(p.internalName); else cur.add(p.internalName);
    await patchSettings({ adultExtensions: [...cur] });
    renderInstalled();
    refreshBridge();
  };
  left.appendChild(adultBtn);
  foot.appendChild(left);
  const right = el('div', 'ext-foot-left');
  const updateBtn = el('button', 'btn btn-small btn-ghost', 'Update');
  updateBtn.onclick = async () => {
    updateBtn.disabled = true;
    try {
      const res = await api.plugins.update(p.id);
      toast(res.updated ? `${p.name} updated` : `${p.name} is up to date`, res.updated ? 'success' : 'info');
      applyToBridgeInBackground();
      renderInstalled();
      refreshBridge();
    } catch (err) {
      toast(`Update failed: ${err.message || err}`, 'error');
    } finally { updateBtn.disabled = false; }
  };
  const removeBtn = el('button', 'btn btn-small btn-danger', 'Remove');
  removeBtn.onclick = async () => {
    const ok = await confirmModal('Remove extension', `Remove “${p.name}” and delete its .cs3 file?`, 'Remove', true);
    if (!ok) return;
    await api.plugins.uninstall(p.id);
    applyToBridgeInBackground();
    toast(`${p.name} removed`);
    renderInstalled();
    refreshBridge();
  };
  right.append(updateBtn, removeBtn);
  foot.appendChild(right);
  card.appendChild(foot);
  return card;
}

$('#update-all').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const results = await api.plugins.updateAll();
    const updated = results.filter((r) => r.updated).length;
    const failed = results.filter((r) => r.error).length;
    toast(`${updated} updated${failed ? `, ${failed} failed` : ''}`, failed ? 'error' : 'success');
    applyToBridgeInBackground();
    renderInstalled();
    refreshBridge();
  } finally { btn.disabled = false; }
});

/* tabs */
$$('#extensions-tabs .tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    $$('#extensions-tabs .tab').forEach((t) => t.classList.toggle('active', t === tab));
    const target = tab.dataset.tab;
    $('#tab-installed').hidden = target !== 'installed';
    $('#tab-discover').hidden = target !== 'discover';
    $('#tab-repos').hidden = target !== 'repos';
    if (target === 'repos') renderRepos();
    if (target === 'discover' && !discoverCache.length) renderDiscover(false);
  });
});

async function renderDiscover(bypassCache) {
  const body = $('#discover-body');
  body.innerHTML = '<div class="loading-line"><div class="spinner"></div> Loading repositories…</div>';
  try {
    const [available, repos] = await Promise.all([api.repos.availablePlugins({ bypassCache }), api.repos.list()]);
    discoverCache = available;
    renderDiscoverBody(available, repos);
  } catch (err) {
    body.innerHTML = '';
    const node = el('div', 'loading-line', `Failed to fetch repositories: ${err.message || err}`);
    body.appendChild(node);
  }
}

function matchesFilter(entry) {
  const installedOnly = $('#plugin-filter-installed').checked;
  if (installedOnly && !entry.installed) return false;
  const q = ($('#plugin-filter').value || '').trim().toLowerCase();
  if (!q) return true;
  const p = entry.plugin || {}; // repo-error / orphan entries still match on repo + orphan name
  const hay = [p.name, p.internalName, p.description, entry.repo && entry.repo.name, (p.tvTypes || []).join(' '), p.language, entry.orphan && entry.orphan.name, entry.orphan && entry.orphan.internalName]
    .filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q);
}

/** Per-repo install stats across the whole (unfiltered) catalogue list. */
function repoInstallStats(available) {
  const stats = new Map();
  for (const entry of available || []) {
    if (!entry.plugin) continue; // repo fetch error rows / removed-repo orphans
    const key = entry.repo.url;
    if (!stats.has(key)) stats.set(key, { repo: entry.repo, total: 0, installed: 0, missing: 0 });
    const s = stats.get(key);
    s.total += 1;
    if (entry.installed) s.installed += 1; else s.missing += 1;
  }
  return stats;
}

/**
 * Per-repository "Download all (N missing)" — the desktop analogue of Android's
 * per-repository download-all. Only the extensions not yet installed are fetched;
 * already-installed ones are left alone.
 */
/** Kick off a bridge reload without holding the UI hostage to it. Toasts failures. */
function applyToBridgeInBackground() {
  Promise.resolve()
    .then(() => api.plugins.applyToBridge())
    .then((res) => {
      const failed = res && Array.isArray(res.failed) ? res.failed : [];
      if (failed.length) toast(`${failed.length} extension${failed.length === 1 ? '' : 's'} failed to load in the bridge`, 'error', 6000);
      refreshBridge();
    })
    .catch((err) => toast(`Bridge reload failed: ${(err && err.message) || err}`, 'error', 6000));
}

const installAllInFlight = new Set();
async function runInstallAll(repoUrl, stats, triggerBtn) {
  if (installAllInFlight.has(repoUrl)) return;
  const repoName = (stats && stats.repo && stats.repo.name) || repoUrl;
  const missing = stats ? stats.missing : 0;
  const ok = await confirmModal(
    'Download missing extensions',
    `Install the ${missing} extension${missing === 1 ? '' : 's'} not yet installed from “${repoName}”? Already-installed extensions are left untouched.`,
    'Download missing',
  );
  if (!ok) return;
  installAllInFlight.add(repoUrl);
  if (triggerBtn) { triggerBtn.disabled = true; triggerBtn.textContent = `Downloading… 0/${missing}`; }
  const off = api.plugins.onInstallAllProgress((p) => {
    if (p && p.repoUrl === repoUrl && triggerBtn) triggerBtn.textContent = `Downloading… ${p.done}/${p.total}`;
  });
  try {
    const result = await api.plugins.installMissing(repoUrl);
    const failed = result.failed || [];
    if (result.installed > 0) {
      // Reload the bridge in the background. Recompiling every enabled extension can
      // take minutes — it used to be awaited BEFORE the toast and the finally block,
      // leaving the button stuck on "Downloading… 94/94" with no feedback at all.
      toast('Applying extensions — the bridge is reloading; providers may take a minute to reappear.', 'info', 5000);
      applyToBridgeInBackground();
    }
    if (failed.length) {
      toast(`${result.installed}/${result.total} installed · failed: ${failed.map((f) => f.name).join(', ')}`, 'error', 8000);
    } else {
      toast(`Downloaded ${result.installed} extension${result.installed === 1 ? '' : 's'} from “${repoName}”`, 'success');
    }
  } catch (err) {
    const message = String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    toast(`Download all failed: ${message}`, 'error', 6000);
  } finally {
    off();
    installAllInFlight.delete(repoUrl);
    discoverCache = [];
    renderDiscover(false);
    renderInstalled();
    renderRepos().catch(() => {});
    refreshBridge();
  }
}

function renderDiscoverBody(available) {
  const body = $('#discover-body');
  body.innerHTML = '';
  const groups = new Map();
  for (const entry of available) {
    if (!matchesFilter(entry)) continue;
    const key = entry.repo.url;
    if (!groups.has(key)) groups.set(key, { repo: entry.repo, items: [], orphans: [], error: null });
    if (entry.error) { groups.get(key).error = entry.error; continue; }
    if (entry.orphan) { groups.get(key).orphans.push(entry); continue; }
    if (entry.plugin) groups.get(key).items.push(entry);
  }
  if (!groups.size) {
    body.innerHTML = '<div class="empty-state small"><h2>Nothing found</h2><p>Add a repository above, or clear the filter.</p></div>';
    return;
  }
  const statsByRepo = repoInstallStats(available);
  for (const group of groups.values()) {
    const section = el('div', 'discover-section');
    const head = el('div', 'discover-section-head');
    head.appendChild(el('div', 'discover-section-title', group.repo.name || group.repo.url));
    const groupStats = statsByRepo.get(group.repo.url);
    if (!group.error && groupStats && groupStats.missing > 0) {
      const dl = el('button', 'btn btn-small btn-ghost download-all-btn', `Download all (${groupStats.missing} missing)`);
      dl.title = `Install the ${groupStats.missing} extension${groupStats.missing === 1 ? '' : 's'} from this repository that are not installed yet`;
      dl.onclick = () => runInstallAll(group.repo.url, groupStats, dl);
      head.appendChild(dl);
    }
    section.appendChild(head);
    if (group.error) {
      section.appendChild(el('div', 'loading-line', `Failed: ${group.error}`));
      body.appendChild(section);
      continue;
    }
    const grid = el('div', 'ext-grid');
    for (const entry of group.items) grid.appendChild(discoverCard(entry));
    for (const entry of group.orphans) grid.appendChild(orphanCard(entry));
    section.appendChild(grid);
    body.appendChild(section);
  }
}

/** Minimal card for an installed extension whose repository was removed. */
function orphanCard(entry) {
  const o = entry.orphan || {};
  const card = el('div', 'ext-card');
  const head = el('div', 'ext-card-head');
  head.appendChild(extIconNode(null, o.name || o.internalName));
  const meta = el('div', null);
  meta.style.minWidth = '0';
  meta.appendChild(el('div', 'ext-name', o.name || o.internalName));
  meta.appendChild(el('div', 'ext-sub', `v${o.version ?? '?'} · removed repository`));
  head.appendChild(meta);
  card.appendChild(head);
  card.appendChild(el('div', 'ext-desc', 'Installed from a repository that is no longer added. The extension is still active — remove it if it misbehaves.'));
  const foot = el('div', 'ext-foot');
  const left = el('div', 'ext-foot-left');
  left.appendChild(el('span', 'update-pill', 'ORPHANED'));
  foot.appendChild(left);
  const right = el('div', 'ext-foot-left');
  const removeBtn = el('button', 'btn btn-small btn-danger', 'Remove');
  removeBtn.onclick = async () => {
    const ok = await confirmModal('Remove extension', `Remove “${o.name || o.internalName}” and delete its .cs3 file?`, 'Remove', true);
    if (!ok) return;
    try { await api.plugins.uninstall(o.internalName); } catch (err) { toast(`Couldn’t remove: ${(err && err.message) || err}`, 'error'); return; }
    applyToBridgeInBackground();
    toast(`${o.name || o.internalName} removed`);
    discoverCache = [];
    renderDiscover(false);
    renderInstalled();
    refreshBridge();
  };
  right.appendChild(removeBtn);
  foot.appendChild(right);
  card.appendChild(foot);
  return card;
}

function discoverCard(entry) {
  const p = entry.plugin;
  const card = el('div', 'ext-card');
  const head = el('div', 'ext-card-head');
  head.appendChild(extIconNode(p.iconUrl, p.name));
  const meta = el('div', null);
  meta.style.minWidth = '0';
  meta.appendChild(el('div', 'ext-name', p.name || p.internalName));
  const sub = [`v${p.version ?? '?'}`, p.language || null].filter(Boolean).join(' · ');
  meta.appendChild(el('div', 'ext-sub', sub));
  head.appendChild(meta);
  card.appendChild(head);
  card.appendChild(el('div', 'ext-desc', p.description || 'No description provided.'));
  const foot = el('div', 'ext-foot');
  const left = el('div', 'ext-foot-left');
  if (entry.updateAvailable) left.appendChild(el('span', 'update-pill', 'UPDATE'));
  if (entry.status && entry.status !== 'ok') left.appendChild(el('span', 'update-pill', String(entry.status).toUpperCase()));
  foot.appendChild(left);
  const right = el('div', 'ext-foot-left');
  if (entry.installed) {
    const label = entry.enabled ? 'Enabled' : 'Disabled';
    const stateLabel = el('span', 'ext-sub', `Installed · ${label}`);
    right.appendChild(stateLabel);
    const toggleBtn = el('button', 'btn btn-small btn-ghost', entry.enabled ? 'Disable' : 'Enable');
    toggleBtn.onclick = async () => {
      toggleBtn.disabled = true;
      try { await api.plugins.setEnabled(p.internalName, !entry.enabled); }
      catch (err) { toast(`Couldn’t update: ${(err && err.message) || err}`, 'error'); toggleBtn.disabled = false; return; }
      applyToBridgeInBackground();
      discoverCache = [];
      renderDiscover(false);
      renderInstalled();
      refreshBridge();
    };
    right.appendChild(toggleBtn);
  } else {
    const installBtn = el('button', 'btn btn-small btn-accent', 'Install');
    installBtn.onclick = async () => {
      installBtn.disabled = true;
      installBtn.textContent = 'Installing…';
      try {
        await api.plugins.install(p, entry.repo.url);
        applyToBridgeInBackground();
        toast(`${p.name} installed`, 'success');
        discoverCache = [];
        renderDiscover(false);
        renderInstalled();
        refreshBridge();
      } catch (err) {
        toast(`Install failed: ${err.message || err}`, 'error', 6000);
        installBtn.disabled = false;
        installBtn.textContent = 'Install';
      }
    };
    right.appendChild(installBtn);
  }
  foot.appendChild(right);
  card.appendChild(foot);
  return card;
}

$('#plugin-filter').addEventListener('input', debounce(() => { if (discoverCache.length) renderDiscoverBody(discoverCache); }, 180));
$('#plugin-filter-installed').addEventListener('change', () => { if (discoverCache.length) renderDiscoverBody(discoverCache); });
$('#repo-add').addEventListener('click', addRepoFromInput);
$('#repo-url-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') addRepoFromInput(); });
async function addRepoFromInput() {
  const input = $('#repo-url-input');
  const url = input.value.trim();
  if (!url) return;
  const btn = $('#repo-add');
  btn.disabled = true;
  try {
    await api.repos.add(url);
    input.value = '';
    discoverCache = [];
    toast('Repository added', 'success');
    renderDiscover(true);
    renderRepos();
  } catch (err) {
    // Electron prefixes errors thrown in the main process; show only the real message
    const message = String((err && err.message) || err).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    toast(`Couldn’t add repository: ${message}`, 'error', 6000);
  } finally { btn.disabled = false; }
}

async function renderCatalog() {
  const wrap = $('#catalog-chips');
  wrap.innerHTML = '';
  let catalog = [];
  try { catalog = await api.repos.catalog(); } catch { /* none */ }
  catalog = [...catalog].sort((a, b) => Number(!!b.verified) - Number(!!a.verified));
  for (const source of catalog) {
    const chip = el('button', `catalog-chip${source.verified ? ' verified' : ''}`, source.name || source.url);
    chip.title = `${source.url}${source.description ? ` — ${source.description}` : ''}`;
    chip.onclick = async () => {
      $('#repo-url-input').value = source.url;
      $('#repo-add').click();
    };
    wrap.appendChild(chip);
  }
  const addAllBtn = $('#catalog-add-all');
  if (addAllBtn) {
    addAllBtn.textContent = catalog.length ? `Add all (${catalog.length})` : 'Add all';
    addAllBtn.disabled = !catalog.length;
    addAllBtn.onclick = addAllCatalogueRepos;
  }
}

/** Bulk-add the whole built-in catalogue offline; entries load on next Discover open. */
async function addAllCatalogueRepos() {
  const btn = $('#catalog-add-all');
  if (btn.disabled) return;
  btn.disabled = true;
  const original = btn.textContent;
  btn.textContent = 'Adding…';
  try {
    const result = await api.repos.addAll();
    discoverCache = [];
    const n = result && typeof result.added === 'number' ? result.added : 0;
    const skipped = result && typeof result.skipped === 'number' ? result.skipped : 0;
    toast(`Added ${n} repositor${n === 1 ? 'y' : 'ies'}${skipped ? ` · ${skipped} already present` : ''}`, 'success', 5000);
    renderRepos();
  } catch (err) {
    toast(`Couldn’t add all repositories: ${err.message || err}`, 'error', 6000);
  } finally {
    btn.disabled = false;
    btn.textContent = original;
  }
}

async function renderRepos() {
  const body = $('#repos-body');
  body.innerHTML = '<div class="loading-line"><div class="spinner"></div> Loading…</div>';
  const [repos, statsByRepo] = await Promise.all([
    api.repos.list(),
    api.repos.availablePlugins({}).then(repoInstallStats).catch(() => new Map()),
  ]);
  body.innerHTML = '';
  if (!repos.length) {
    body.innerHTML = '<div class="empty-state small"><h2>No repositories</h2><p>Add one from the Discover tab.</p></div>';
    return;
  }
  for (const repo of repos) {
    const card = el('div', 'repo-card');
    const info = el('div', 'repo-info');
    info.appendChild(el('div', 'repo-name', repo.name));
    info.appendChild(el('div', 'repo-url', repo.url));
    if (repo.description) info.appendChild(el('div', 'repo-desc', repo.description));
    card.appendChild(info);
    const repoStats = statsByRepo.get(repo.url);
    if (repoStats && repoStats.missing > 0) {
      const dl = el('button', 'btn btn-small btn-ghost download-all-btn', `Download all (${repoStats.missing} missing)`);
      dl.title = `Install all ${repoStats.total} extensions from this repository`;
      dl.onclick = () => runInstallAll(repo.url, repoStats, dl);
      card.appendChild(dl);
    }
    const toggle = el('label', 'switch');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = repo.enabled !== false;
    input.setAttribute('aria-label', `Enable ${repo.name}`);
    input.onchange = async () => {
      await api.repos.setEnabled(repo.url, input.checked);
      discoverCache = [];
      toast(input.checked ? 'Repository enabled' : 'Repository disabled');
    };
    toggle.appendChild(input);
    toggle.appendChild(el('span', 'switch-track'));
    card.appendChild(toggle);
    const remove = el('button', 'btn btn-small btn-danger', 'Remove');
    remove.onclick = async () => {
      const ok = await confirmModal('Remove repository', `Remove “${repo.name}” and any extensions installed from it?`, 'Remove', true);
      if (!ok) return;
      await api.repos.remove(repo.url);
      discoverCache = [];
      toast('Repository removed');
      renderRepos();
      renderInstalled();
      refreshBridge();
    };
    card.appendChild(remove);
    body.appendChild(card);
  }
}

$('#extensions-reload').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const result = await api.plugins.applyToBridge();
    const failed = (result.failed || []).length;
    const loaded = (result.providers || []).length;
    toast(`Bridge reloaded — ${loaded} provider${loaded === 1 ? '' : 's'}${failed ? ` · ${failed} failed to load` : ''}`, failed ? 'error' : 'success');
    if (failed) console.warn('failed plugins', result.failed);
    refreshBridge();
  } catch (err) {
    toast(`Reload failed: ${err.message || err}`, 'error');
  } finally { btn.disabled = false; }
});

/* ═══════════ SETTINGS screen ═══════════ */
async function renderSettings() {
  const body = $('#settings-body');
  body.innerHTML = '<div class="loading-line"><div class="spinner"></div> Loading…</div>';
  const [settings, appInfo, traktStatus] = await Promise.all([
    api.settings.get(),
    api.appInfo().catch(() => ({})),
    api.trakt.status().catch(() => null),
  ]);
  state.settings = settings;
  body.innerHTML = '';

  // ── Appearance ────────────────────────────────────────────────────────────
  const appearance = settingsCard('Appearance', 'Theme, accent and motion');
  appearance.appendChild(settingRow('Theme', 'Netflix is near-black with the cinema-red accent; Noir is AMOLED true black; Linen is a neutral light theme', (() => {
    const seg = el('div', 'segmented');
    for (const [value, label] of [['premiere', 'Netflix'], ['noir', 'Amoled Black'], ['linen', 'Linen Light']]) {
      const b = el('button', settings.theme === value ? 'active' : '', label);
      b.onclick = async () => { await patchSettings({ theme: value }); renderSettings(); };
      seg.appendChild(b);
    }
    return seg;
  })()));
  appearance.appendChild(settingRow('Accent colour', 'Used across buttons, focus and playback', (() => {
    const sw = el('div', 'swatches');
    for (const color of ACCENTS) {
      const b = el('button', `swatch${(settings.accent || '').toUpperCase() === color ? ' active' : ''}`);
      b.style.background = color;
      b.title = color;
      b.onclick = async () => { await patchSettings({ accent: color }); renderSettings(); };
      sw.appendChild(b);
    }
    return sw;
  })()));
  appearance.appendChild(settingRow('Reduce motion', 'Minimise animations (accessibility)', toggle(
    !!settings.reduceMotion,
    async (v) => { await patchSettings({ reduceMotion: v }); document.documentElement.style.setProperty('--screen-anim', v ? 'none' : ''); } )));
  body.appendChild(appearance);

  // ── Playback ─────────────────────────────────────────────────────────────
  const playback = settingsCard('Playback', 'Quality, skip behaviour and autoplay');
  playback.appendChild(settingRow('Default quality', 'Applied when opening a stream', (() => {
    const seg = el('div', 'segmented');
    for (const [value, label] of [['auto', 'Auto'], ['highest', 'Highest'], ['lowest', 'Lowest']]) {
      const b = el('button', settings.defaultQuality === value ? 'active' : '', label);
      b.onclick = async () => { await patchSettings({ defaultQuality: value }); renderSettings(); };
      seg.appendChild(b);
    }
    return seg;
  })()));
  playback.appendChild(settingRow('Skip intro (seconds)', 'Auto-seek every episode by N seconds', (() => {
    const input = document.createElement('input');
    input.type = 'number'; input.min = '0'; input.max = '600'; input.step = '5';
    input.className = 'number-input'; input.value = String(settings.skipIntroSeconds ?? 0);
    input.onchange = () => patchSettings({ skipIntroSeconds: Math.max(0, Number(input.value) || 0) });
    return input;
  })()));
  playback.appendChild(settingRow('Autoplay next episode', 'Start the following episode automatically', toggle(!!settings.autoplayNext, (v) => patchSettings({ autoplayNext: v }))));
  playback.appendChild(settingRow('Play intro before content', 'Show the cinelab pre-roll on fresh starts — never on resume, auto-next, retries or transcode restarts', toggle(settings.playPreRollIntro !== false, (v) => patchSettings({ playPreRollIntro: v }))));
  playback.appendChild(settingRow('Hardware acceleration', 'Use the GPU for video decode (restart required)', toggle(!!settings.hardwareAcceleration, (v) => patchSettings({ hardwareAcceleration: v }))));
  body.appendChild(playback);

  // ── Content ──────────────────────────────────────────────────────────────
  const content = settingsCard('Content', 'What shows up in Explore and Home');
  content.appendChild(settingRow('Show adult content', 'Titles and extensions marked as adult are hidden from Home, Search and your library unless this is on. Off by default. You can flag individual extensions as adult from the Extensions tab.', toggle(!!settings.showAdult, (v) => patchSettings({ showAdult: v }))));
  body.appendChild(content);

  // ── Explore & tracking ────────────────────────────────────────────────────
  const tracking = settingsCard('Explore & tracking', 'TMDB discovery, intro/outro skip and Trakt scrobbling');
  // Personal credentials are stored in the main process and never sent to the
  // renderer — inputs start empty and show a "saved" placeholder instead.
  const keyInput = (secretSet, secretKey, placeholder, onCommit, type = 'text') => {
    const input = document.createElement('input');
    input.type = type;
    input.className = 'text-input';
    const saved = !!(secretSet && secretSet[secretKey]);
    input.placeholder = saved ? '•••••••• saved — type to replace, clear to remove' : placeholder;
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = '';
    input.title = saved ? 'A value is saved on this device. Type a new one to replace it, or clear the field to remove it.' : '';
    input.onchange = () => onCommit(input.value.trim());
    return input;
  };
  const secretSet = settings.secretSet || {};
  tracking.appendChild(settingRow('TMDB API key', 'Release installers bundle a key at build time (GitHub Actions secret, never committed) — paste your own themoviedb.org key here only as a fallback', keyInput(secretSet, 'tmdbApiKey', 'Leave empty to use the built-in key…', (v) => patchSettings({ tmdbApiKey: v }))));
  tracking.appendChild(settingRow('Skip intro & outro', 'Crowdsourced IntroDB segments (needs TMDB key); AniSkip v2 for anime — works without any ID', toggle(!!settings.skipIntroOutro, (v) => patchSettings({ skipIntroOutro: v }))));
  tracking.appendChild(settingRow('Auto-skip segments', 'Seek automatically instead of showing a Skip button', toggle(!!settings.skipAuto, (v) => patchSettings({ skipAuto: v }))));
  tracking.appendChild(settingRow('AnimeSkip client ID (anime-skip.com)', 'Optional — only for the legacy anime-skip.com service. The built-in AniSkip v2 (api.aniskip.com) needs no ID.', keyInput(secretSet, 'animeSkipClientId', 'Client ID…', (v) => patchSettings({ animeSkipClientId: v }))));
  tracking.appendChild(settingRow('Trakt client ID', 'Register a free app at trakt.tv/oauth/applications and enable device code', keyInput(secretSet, 'traktClientId', 'Client ID…', (v) => patchSettings({ traktClientId: v }))));
  tracking.appendChild(settingRow('Trakt client secret', 'Stored on this device only; used solely for the sign-in flow', keyInput(secretSet, 'traktClientSecret', 'Client secret…', (v) => patchSettings({ traktClientSecret: v }), 'password')));
  tracking.appendChild(settingRow('OpenSubtitles API key', 'Free key from opensubtitles.com (Consumers API) — lets you search & download subtitles right inside the player (Sources & subtitles panel). Stored on this device only', keyInput(secretSet, 'openSubtitlesApiKey', 'API key…', (v) => patchSettings({ openSubtitlesApiKey: v }), 'password')));
  tracking.appendChild(settingRow('Trakt', 'Report finished movies & episodes to your Trakt history', (() => {
    const box = el('div', 'trakt-box');
    const status = el('div', 'trakt-status', traktStatus?.signedIn
      ? `Signed in${traktStatus.user?.username ? ` as ${traktStatus.user.username}` : ''}`
      : (traktStatus?.configured ? 'Not signed in' : 'Add your client ID & secret first'));
    box.appendChild(status);
    if (traktStatus?.signedIn) {
      const out = el('button', 'btn btn-ghost btn-small', 'Sign out');
      out.onclick = async () => { await api.trakt.signOut(); toast('Signed out of Trakt', 'info'); renderSettings(); };
      box.appendChild(out);
    } else {
      const signIn = el('button', 'btn btn-accent btn-small', 'Sign in with Trakt');
      signIn.onclick = async () => {
        signIn.disabled = true;
        signIn.textContent = 'Contacting Trakt…';
        try {
          const res = await api.trakt.signIn();
          box.innerHTML = '';
          box.appendChild(el('div', 'trakt-code', res.userCode));
          box.appendChild(el('div', 'setting-hint', `Enter this code at ${res.verificationUrl} — this page updates once you approve.`));
          const open = el('button', 'btn btn-accent btn-small', 'Open trakt.tv/activate');
          open.onclick = () => api.openExternal(res.verificationUrl);
          box.appendChild(open);
        } catch (err) {
          toast((err && err.message) || 'Trakt sign-in failed', 'error');
          renderSettings();
        }
      };
      box.appendChild(signIn);
    }
    return box;
  })()));
  body.appendChild(tracking);

  // ── Subtitles ─────────────────────────────────────────────────────────────
  const subs = settingsCard('Subtitles', 'Size and colour for WebVTT tracks');
  subs.appendChild(settingRow('Size', `${settings.subtitleSize ?? 100}% of default`, (() => {
    const input = document.createElement('input');
    input.type = 'range'; input.min = '60'; input.max = '200'; input.step = '10';
    input.className = 'range'; input.value = String(settings.subtitleSize ?? 100);
    const valueNode = el('span', 'setting-hint', `${input.value}%`);
    valueNode.style.minWidth = '42px'; valueNode.textAlign = 'right';
    input.oninput = () => { valueNode.textContent = `${input.value}%`; };
    input.onchange = () => { patchSettings({ subtitleSize: Number(input.value) }); applySubtitleStyle(Number(input.value), settings.subtitleColor); };
    const wrap = el('div'); wrap.style.cssText = 'display:flex;gap:10px;align-items:center';
    wrap.append(input, valueNode);
    return wrap;
  })()));
  subs.appendChild(settingRow('Colour', 'Applies to rendered tracks', (() => {
    const sw = el('div', 'swatches');
    for (const color of SUBTITLE_COLORS) {
      const b = el('button', `swatch${(settings.subtitleColor || '#FFFFFF').toUpperCase() === color ? ' active' : ''}`);
      b.style.background = color;
      b.onclick = async () => { await patchSettings({ subtitleColor: color }); applySubtitleStyle(settings.subtitleSize, color); renderSettings(); };
      sw.appendChild(b);
    }
    return sw;
  })()));
  body.appendChild(subs);

  // ── Network / updates ─────────────────────────────────────────────────────
  const network = settingsCard('Network', 'How the app fetches repositories and extensions');
  network.appendChild(settingRow('jsDelivr proxy', 'Always fetch GitHub content through cdn.jsdelivr.net (auto-engaged after two consecutive raw.githubusercontent.com failures — undo from the toast)', toggle(!!settings.jsdelivrProxy, (v) => patchSettings({ jsdelivrProxy: v }))));
  network.appendChild(settingRow('Check app and extension updates on launch', 'Check for Cinelab desktop releases and automatically update enabled extensions at startup', toggle(!!settings.checkUpdatesOnLaunch, (v) => patchSettings({ checkUpdatesOnLaunch: v }))));
  body.appendChild(network);

  // ── Storage ───────────────────────────────────────────────────────────────
  const storage = settingsCard('Storage', 'Where files live on this machine');
  const dl = el('div', 'path-box', appInfo.downloadDir || 'Not resolved yet');
  storage.appendChild(settingRow('Download folder', 'Direct media files are saved here', (() => {
    const b = el('button', 'btn btn-small btn-ghost', 'Change…');
    b.onclick = async () => { const picked = await api.pickDownloadDir(); if (picked) renderSettings(); };
    return b;
  })()));
  storage.appendChild(dl);
  storage.appendChild(settingRow('App data', 'Settings, library, watch progress', (() => {
    const b = el('button', 'btn btn-small btn-ghost', 'Open');
    b.onclick = () => appInfo.userData && api.openPath(appInfo.userData);
    return b;
  })()));
  body.appendChild(storage);

  // ── Android backup ──────────────────────────────────────────────────────────
  const backup = settingsCard('Android backup', 'Import from your Cinelab phone backup');
  backup.appendChild(settingRow('Import backup', 'Restores library, search history and watch positions. Accounts and settings are never imported — unknown keys are ignored.', (() => {
    const b = el('button', 'btn btn-small btn-ghost', 'Import from backup…');
    b.onclick = async () => {
      b.disabled = true;
      try {
        const result = await api.backup.import();
        if (!result || result.canceled) return;
        if (!result.ok) { toast(result.message || 'Import failed', 'error'); return; }
        showBackupSummary(result);
        renderLibrary().catch(() => {});
      } finally { b.disabled = false; }
    };
    return b;
  })()));
  body.appendChild(backup);

  // ── About ───────────────────────────────────────────────────────────────────
  const about = settingsCard('About', 'Cinelab');
  const madeWith = el('div', 'setting-row made-with-suborno');
  madeWith.appendChild(el('div', 'setting-label', 'Made with 💙 by Suborno'));
  about.appendChild(madeWith);
  about.appendChild(settingRow('Updates', 'Updates download in the background and install on restart', (() => {
    const wrap = el('div', 'update-check');
    const b = el('button', 'btn btn-small btn-ghost', 'Check for updates');
    const status = el('div', 'setting-hint');
    const RELEASES_PAGE = 'https://github.com/Su-borno7/Cinelab/releases';
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = 'Checking…';
      status.textContent = '';
      try {
        const result = await api.checkForUpdates();
        wrap.querySelectorAll('.update-dl').forEach((n) => n.remove());
        const AUTO_OWNED = result.via === 'auto' && ['current', 'update-available', 'update-ready', 'error', 'not-available', 'skipped'].includes(result.status);
        if (AUTO_OWNED) {
          // electron-updater path (Windows NSIS / Linux AppImage): the update
          // downloads in the background; one click installs it.
          if (result.status === 'current') {
            status.textContent = `You're on the latest version.`;
          } else if (result.status === 'update-available') {
            status.textContent = `Update available: v${result.version} — downloading in the background. You'll be asked to restart when it's ready.`;
            const sink = (p) => { if (!status.isConnected) { updateProgressSinks.delete(sink); return; } paintUpdateProgress({ label: status }, p); };
            updateProgressSinks.add(sink);
            if (updateProgressState) paintUpdateProgress({ label: status }, updateProgressState);
          } else if (result.status === 'update-ready') {
            status.textContent = `Update ready: v${result.version}`;
            const install = el('button', 'btn btn-small btn-accent update-dl', 'Restart to install');
            install.onclick = () => api.updatesInstall();
            wrap.insertBefore(install, status);
          } else if (result.status === 'not-available') {
            // The updater looked at the tag's metadata and decided nothing is coming —
            // say exactly that instead of "downloading in the background".
            status.textContent = 'The update feed reports no update available for this build.';
            const dl = el('button', 'btn btn-small btn-ghost update-dl', 'Download installer');
            dl.onclick = () => api.openExternal(result.url || RELEASES_PAGE);
            wrap.insertBefore(dl, status);
          } else if (result.status === 'skipped') {
            status.textContent = `You skipped v${result.version} — it won’t be announced automatically.`;
            const dl = el('button', 'btn btn-small btn-ghost update-dl', 'Download installer');
            dl.onclick = () => api.openExternal(result.url || RELEASES_PAGE);
            wrap.insertBefore(dl, status);
          } else {
            status.textContent = `Couldn't update automatically: ${result.message || 'unknown error'}`;
            const dl = el('button', 'btn btn-small btn-ghost update-dl', 'Download installer');
            dl.onclick = () => api.openExternal(result.url || RELEASES_PAGE);
            wrap.insertBefore(dl, status);
          }
        } else if (result.status === 'current') {
          status.textContent = `You're on the latest version (${result.latest}).`;
        } else if (result.status === 'update-available') {
          status.textContent = result.skipped
            ? `Update available: v${result.version} (you skipped it — the auto prompt stays quiet).`
            : `Update available: v${result.version} (you have ${result.current}).`;
          const dl = el('button', 'btn btn-small btn-accent update-dl', 'Download');
          dl.onclick = () => api.openExternal(result.url);
          wrap.insertBefore(dl, status);
        } else if (result.status === 'throttled') {
          const retry = result.retryAt ? new Date(result.retryAt) : null;
          status.textContent = `Checked recently — next automatic check ${retry ? retry.toLocaleString() : 'tomorrow'}.`;
        } else if (result.status === 'unknown') {
          status.textContent = result.message || 'Nothing cached yet — try again later.';
        } else if (result.status === 'skipped') {
          status.textContent = `v${result.version} is available but skipped.`;
        } else {
          status.textContent = `Couldn't check: ${result.message || 'unknown error'}`;
        }
      } catch (err) {
        status.textContent = `Couldn't check: ${err && err.message ? err.message : err}`;
      } finally {
        b.disabled = false;
        b.textContent = 'Check for updates';
      }
    };
    wrap.appendChild(b);
    wrap.appendChild(status);
    return wrap;
  })()));
  about.appendChild(settingRow('Version', appInfo.version || '0.0.0', (() => {
    const b = el('button', 'btn btn-small btn-ghost', 'Copy diagnostics');
    b.onclick = async () => {
      const info = [
        `Cinelab ${appInfo.version || '?'} (${appInfo.packaged ? 'packaged' : 'dev'})`,
        `Electron ${appInfo.electron || '?'} · Chromium ${appInfo.chromium || '?'} · Node ${appInfo.node || '?'}`,
        `Platform: ${appInfo.platform || '?'}`,
        `Bridge: ${appInfo.bridge ? JSON.stringify(appInfo.bridge) : 'unknown'}`,
      ].join('\n');
      try { await navigator.clipboard.writeText(info); toast('Diagnostics copied', 'success'); }
      catch { toast('Clipboard unavailable', 'error'); }
    };
    return b;
  })()));
  body.appendChild(about);
}

function settingsCard(title, subtitle) {
  const card = el('div', 'settings-card');
  card.appendChild(el('h2', null, title));
  card.appendChild(el('div', 'card-sub', subtitle));
  return card;
}
function settingRow(label, hint, control) {
  const row = el('div', 'setting-row');
  const wrap = el('div', null);
  wrap.appendChild(el('div', 'setting-label', label));
  if (hint) wrap.appendChild(el('div', 'setting-hint', hint));
  row.appendChild(wrap);
  row.appendChild(control);
  return row;
}
function toggle(initial, onChange) {
  const label = el('label', 'switch');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = !!initial;
  input.onchange = () => onChange(input.checked);
  label.appendChild(input);
  label.appendChild(el('span', 'switch-track'));
  return label;
}
function applySubtitleStyle(sizePct, color) {
  let styleEl = document.getElementById('subtitle-style');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'subtitle-style';
    document.head.appendChild(styleEl);
  }
  const scale = Math.min(2, Math.max(0.6, (sizePct || 100) / 100));
  styleEl.textContent = `video::cue { color: ${color || '#FFFFFF'}; font-size: ${Math.round(scale * 100)}%; }`;
}

/* ═══════════ wiring: shell, top bar, navigation ═══════════ */
// Global back button — visible on every screen. history.back() walks the hash
// stack; on a fresh start there is nothing to pop, so land on Home instead.
const goBack = () => {
  if (window.history.length > 1) window.history.back();
  else window.location.hash = '#/home';
};
$('#tb-back').addEventListener('click', goBack);
$('#tb-min').addEventListener('click', () => api.window.minimize());
$('#tb-close').addEventListener('click', () => api.window.close());
const REPORT_ISSUE_URL = 'https://github.com/Su-borno7/Cinelab/issues/new';
$('#tb-report').addEventListener('click', async () => {
  let url = REPORT_ISSUE_URL;
  try {
    const info = await api.appInfo();
    const body = [
      '## What happened?',
      '',
      '',
      '## Steps to reproduce',
      '1. ',
      '',
      '## What did you expect?',
      '',
      '',
      '## Build',
      `- Cinelab Desktop ${info.version} (${info.platform})`,
      `- Electron ${info.electron}`,
    ].join('\n');
    url += `?labels=bug&title=${encodeURIComponent('desktop: ')}&body=${encodeURIComponent(body)}`;
  } catch { /* open a plain issue form if app info is unavailable */ }
  try { api.openExternal(url); } catch { /* ignore */ }
});
const maxBtn = $('#tb-max');
maxBtn.addEventListener('click', async () => {
  await api.window.toggleMaximize();
  syncMaximizeButton();
});
function syncMaxIcon(maximized) {
  // SVGs don't reflect the .hidden property — toggle the attribute (see setPlayIcon).
  $('.ic-max', maxBtn).toggleAttribute('hidden', maximized);
  $('.ic-restore', maxBtn).toggleAttribute('hidden', !maximized);
}
async function syncMaximizeButton() {
  const maximized = await api.window.isMaximized().catch(() => false);
  syncMaxIcon(maximized);
}
api.window.onMaximizedChanged((maximized) => {
  syncMaxIcon(maximized);
});
api.trakt.onChanged((payload) => {
  if (payload && payload.signedIn) {
    toast(`Signed in to Trakt${payload.user?.username ? ` as ${payload.user.username}` : ''}`, 'success');
  } else if (payload && payload.error) {
    toast(payload.error, 'error');
  }
  if (!$('#screen-settings').hidden) renderSettings();
});

$$('.nav-item').forEach((btn) => btn.addEventListener('click', () => go(btn.dataset.nav)));
$('#home-refresh').addEventListener('click', () => renderHome(true));
$('#home-offline-retry').addEventListener('click', async () => {
  $('#home-offline-retry').textContent = 'Retrying…';
  await api.plugins.applyToBridge().catch(() => {});
  const ok = await refreshBridge();
  $('#home-offline-retry').textContent = 'Retry';
  if (ok) renderHome(true);
});
$('#home-empty-cta').addEventListener('click', () => go('extensions'));

$('#downloads-open-dir').addEventListener('click', async () => {
  const info = await api.appInfo().catch(() => ({}));
  if (info.downloadDir) api.openPath(info.downloadDir);
});
$('#downloads-clear-done').addEventListener('click', async () => {
  const jobs = await api.downloads.list();
  const finished = jobs.filter((j) => j.status === 'done' || j.status === 'error' || j.status === 'cancelled');
  for (const job of finished) await api.downloads.remove(job.id, { deleteFile: false });
  renderDownloads();
});

if (typeof api.onTranscodeFailed === 'function') {
  api.onTranscodeFailed((info) => {
    if (info && info.tail) {
      player.lastTranscodeFail = { tail: String(info.tail), at: Date.now() };
      try { console.error('[transcode] ffmpeg failed before first byte (ss=%s):\n%s', info.offset, info.tail); } catch { /* ignore */ }
    }
  });
}

api.onExtensionsChanged((eventName) => {
  if (eventName === 'bridge-ready') {
    // The bridge finished (re)loading its plugins — e.g. startup reload. Refresh the pill
    // and re-render Home so provider rows fill in without a manual visit to another tab.
    refreshBridge().then(() => {
      if (!$('#screen-home').hidden) renderHome();
      else if (!$('#screen-extensions').hidden) renderInstalled();
    });
    return;
  }
  if (eventName === 'reachability-jsdelivr') {
    toastWithAction(
      'raw.githubusercontent.com unreachable — extensions will fetch via jsDelivr for now.',
      'Undo',
      () => api.undoJsdelivrAutoSwitch(),
    );
    return;
  }
  if (!$('#screen-extensions').hidden) renderInstalled();
  else refreshBridge();
});

/* ═══════════ in-app update prompt ═══════════
 * The main process pushes 'update:available' (background download started — self-update
 * platforms) and 'update:ready' (downloaded, or a plain GitHub check found a newer
 * release on platforms that cannot self-update). We render one in-app prompt for both,
 * instead of relying on a native OS dialog the app does not control. */
const updatePromptSeen = new Set();

/* Update prompts must never clobber an open dialog (closing it here would discard a
   pending confirmation/name prompt and leave its promise unsettled). Queue them and
   show after the open dialog closes — closeModal() calls flushUpdatePromptQueue(). */
const updatePromptQueue = [];

/** The update prompt currently on screen (so update:error can re-render it), or null. */
let openUpdateModal = null;

function showUpdateModalNow(kind, payload) {
  if (kind === 'available') showUpdateAvailableModal(payload);
  else showUpdateReadyModal(payload);
}

function requestShowUpdateModal(kind, payload) {
  if (!$('#modal-root').hidden) {
    if (kind === 'ready' && transitionOpenDownloadModalToReady(payload)) return;
    updatePromptQueue.push({ kind, payload });
    return;
  }
  try { showUpdateModalNow(kind, payload); } catch (err) { console.error('[update] prompt failed:', err); }
}

/** Drop queued prompts matching `match(item)` — e.g. all 'available' prompts after a failure,
 *  or the prompt for a version the user just skipped. */
function purgeQueuedUpdatePrompts(match) {
  for (let i = updatePromptQueue.length - 1; i >= 0; i -= 1) {
    if (match(updatePromptQueue[i])) updatePromptQueue.splice(i, 1);
  }
}

/**
 * A queued prompt may be stale by the time its turn comes: the download may have
 * finished (show the ready prompt instead), failed, or the version may have been
 * skipped (say nothing). Re-read the live updater state before surfacing anything.
 * Returns the (possibly rewritten) item to show, or null to drop it.
 */
async function recheckQueuedPrompt(item) {
  if (typeof api.updatesGetState !== 'function') return item; // cannot verify — show as queued
  const state = await api.updatesGetState().catch(() => null);
  if (!state) return item; // updater unreachable — show as queued
  const version = item.payload && item.payload.version;
  if (item.kind === 'ready') {
    if (item.payload && item.payload.canSelfUpdate === false) {
      // Manual platform (no self-update, nothing to download): the prompt is valid as
      // long as the release is still known-available.
      return state.available && state.available.version === version ? item : null;
    }
    return state.downloaded && state.downloaded.version === version ? item : null;
  }
  // 'available'
  if (state.downloaded && state.downloaded.version === version) {
    // Download completed while the prompt sat queued — surface the ready prompt instead.
    return { kind: 'ready', payload: { ...item.payload, version, canSelfUpdate: state.canSelfUpdate !== false, current: state.current || item.payload.current, url: state.url || item.payload.url } };
  }
  return state.available && state.available.version === version ? item : null;
}

async function flushUpdatePromptQueue() {
  if (!$('#modal-root').hidden) return; // something else is showing — try again on its close
  while (updatePromptQueue.length) {
    const next = updatePromptQueue.shift();
    let fresh = null;
    try { fresh = await recheckQueuedPrompt(next); } catch (err) { console.error('[update] queued prompt recheck failed:', err); fresh = next; }
    if (!fresh) continue; // stale — dropped for good
    // This item makes any queued prompt for the same version redundant — drop them so
    // one download can never produce two ready prompts.
    const v = fresh.payload && fresh.payload.version;
    purgeQueuedUpdatePrompts((item) => {
      if (!item || !item.payload || item.payload.version !== v) return false;
      return fresh.kind === 'ready' ? true : item.kind === 'available';
    });
    if (!$('#modal-root').hidden) { updatePromptQueue.unshift(fresh); return; } // a modal raced in while we awaited — keep ours, try again on its close
    try { showUpdateModalNow(fresh.kind, fresh.payload); } catch (err) { console.error('[update] queued prompt failed:', err); }
    return;
  }
}


/** Live progress for the background update download (electron-updater's download-progress).
 *  The update prompt and the Settings “Check for updates” row both render from this;
 *  sinks are called on every event and drop themselves once their node is gone. */
let updateProgressState = null; // { percent, transferred, total, bytesPerSecond }
const updateProgressSinks = new Set();
function notifyUpdateProgress(p) {
  updateProgressState = p;
  for (const sink of [...updateProgressSinks]) {
    try { sink(p); } catch { updateProgressSinks.delete(sink); }
  }
}
function fmtMb(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  return n >= 1024 * 1024 * 1024 ? `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB` : `${Math.max(1, Math.round(n / (1024 * 1024)))} MB`;
}
function fmtRate(bps) {
  const n = Number(bps);
  if (!Number.isFinite(n) || n <= 0) return null;
  return n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB/s` : `${Math.round(n / 1024)} KB/s`;
}
/** Paint `sink.fill`/`sink.label` from a progress event. */
function paintUpdateProgress(sink, p) {
  if (!p) return;
  const pct = Number(p.percent);
  const pctText = Number.isFinite(pct) ? `${Math.min(100, Math.max(0, pct)).toFixed(0)}%` : '';
  if (sink.fill) sink.fill.style.width = `${Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0}%`;
  if (sink.label) {
    const parts = [];
    if (p.transferred != null && p.total) parts.push(`${fmtMb(p.transferred)} of ${fmtMb(p.total)}`);
    if (pctText) parts.push(pctText);
    const rate = fmtRate(p.bytesPerSecond);
    if (rate) parts.push(rate);
    sink.label.textContent = `Downloading update… ${parts.join(' · ')}`;
  }
}
/**
 * Launch-time extension auto-update report. Updates get an in-app modal naming
 * what was reloaded onto the bridge; failures show an error toast (and are listed
 * in the same modal when both happened) — never silently swallowed.
 */
function presentAutoExtensionUpdates(results) {
  const list = Array.isArray(results) ? results : [];
  const nameOf = (r) => (r && r.plugin && r.plugin.name) || (r && r.name) || (r && r.id) || 'extension';
  const updated = list.filter((r) => r && r.updated).map(nameOf);
  const failed = list.filter((r) => r && r.error).map((r) => ({ name: nameOf(r), error: String(r.error) }));
  const reload = () => api.plugins.applyToBridge().finally(() => refreshBridge());
  if (updated.length) {
    openModal((card, close) => {
      card.appendChild(el('h2', null, failed.length ? 'Extensions updated — some failed' : 'Extensions updated'));
      card.appendChild(el('p', null, `${updated.length} extension${updated.length === 1 ? ' was' : 's were'} updated${failed.length === 0 ? ' and reloaded onto the bridge' : ''}:`));
      const ul = el('ul', 'update-list');
      for (const name of updated) ul.appendChild(el('li', null, name));
      card.appendChild(ul);
      if (failed.length) {
        card.appendChild(el('div', 'setting-hint', `${failed.length} failed:`));
        const ulFail = el('ul', 'update-list update-fail-list');
        for (const f of failed) ulFail.appendChild(el('li', null, `${f.name} — ${f.error}`));
        card.appendChild(ulFail);
      }
      const actions = el('div', 'modal-actions');
      const ok = el('button', 'btn btn-accent', 'OK');
      ok.onclick = close;
      actions.append(ok);
      card.appendChild(actions);
    });
    reload();
    return;
  }
  if (failed.length) {
    const first = failed[0];
    toast(failed.length === 1
      ? `Extension “${first.name}” failed to auto-update: ${first.error}`
      : `${failed.length} extensions failed to auto-update — first: ${first.name} (${first.error})`, 'error');
  }
}

/**
 * Instant popup when a newer desktop release is first detected (Windows/Linux
 * self-update path emits update:available the moment discovery confirms one).
 * Deliberately a modal, not a toast — the install itself still completes in the
 * background and a second prompt (“Update ready to install”) appears when the
 * download lands.
 */
function showUpdateAvailableModal(payload) {
  const version = (payload && payload.version) || '?';
  let refCard = null;
  let refClose = null;
  let sink = null; // assigned inside buildContent; outer close handlers reference it
  openModal((card, close) => {
    refCard = card;
    card.appendChild(el('h2', null, 'Update available'));
    card.appendChild(el('p', null, `Cinelab ${version} is downloading in the background — you’ll get one more prompt when it’s ready to install (or it installs when you next quit).`));
    // Live progress for the background download — electron-updater pushes update:progress.
    const prog = el('div', 'update-dl-progress');
    prog.style.cssText = 'margin: 6px 0 2px';
    const bar = el('div', 'download-bar');
    bar.style.marginTop = '0';
    const fill = el('div');
    fill.style.width = '0%';
    bar.appendChild(fill);
    const label = el('div', 'setting-hint', updateProgressState ? '' : 'Starting download…');
    label.style.marginTop = '6px';
    prog.append(bar, label);
    card.appendChild(prog);
    sink = (p) => {
      if (!fill.isConnected) { updateProgressSinks.delete(sink); return; }
      paintUpdateProgress({ fill, label }, p);
    };
    updateProgressSinks.add(sink);
    if (updateProgressState) paintUpdateProgress({ fill, label }, updateProgressState);
    const origClose = close;
    close = () => { updateProgressSinks.delete(sink); openUpdateModal = null; origClose(); };
    refClose = close;
    const actions = el('div', 'modal-actions');
    const skip = el('button', 'btn btn-ghost', 'Skip this version');
    skip.onclick = () => {
      try { api.updatesSkip?.(version); } catch { /* best effort */ }
      // A ready prompt for this version may be sitting in the queue behind this modal — drop it.
      purgeQueuedUpdatePrompts((item) => item && item.payload && item.payload.version === version);
      // …and don't let a ready event that lands after this skip raise it either.
      updatePromptSeen.add(`ready:${version}`);
      toast(`Download stopped — version ${version} won’t be announced again.`, 'info');
      close();
    };
    const got = el('button', 'btn btn-accent', 'Got it');
    got.onclick = close;
    actions.append(skip, got);
    card.appendChild(actions);
  }, () => { updateProgressSinks.delete(sink); openUpdateModal = null; });
  if (refCard && refClose) openUpdateModal = { kind: 'available', card: refCard, close: refClose, version };
}

/** Render the ready-to-install (or manual "update available") body into `card`.
 *  Shared by the ready-event path and the in-place transition of the open download modal. */
function renderUpdateReadyCard(card, close, payload) {
  const version = (payload && payload.version) || '?';
  const canSelfUpdate = !!(payload && payload.canSelfUpdate);
  card.appendChild(el('h2', null, canSelfUpdate ? 'Update ready to install' : 'Update available'));
  card.appendChild(el('p', null, canSelfUpdate
    ? `Cinelab ${version} has been downloaded. Restart now to install it, or keep watching — it will install when you quit.`
    : `Cinelab ${version} is available — you have ${payload && payload.current ? payload.current : 'the current version'}. Download the installer from the release page; your library and settings stay untouched.`));
  const actions = el('div', 'modal-actions');
  if (!canSelfUpdate) {
    const skip = el('button', 'btn btn-ghost', 'Skip this version');
    skip.onclick = () => { try { api.updatesSkip?.(version); } catch { /* best effort */ } close(); };
    actions.appendChild(skip);
  }
  const later = el('button', 'btn btn-ghost', 'Later');
  later.onclick = close;
  const primary = el('button', 'btn btn-accent', canSelfUpdate ? 'Restart now' : 'Download');
  primary.onclick = async () => {
    if (canSelfUpdate) {
      close();
      try {
        const ok = await api.updatesInstall();
        if (ok !== true) toast('Update downloaded — it installs when you quit Cinelab.', 'info', 4000);
      } catch (err) {
        toast(`Couldn't install automatically: ${err && err.message ? err.message : err}`, 'error');
      }
      return;
    }
    try { api.openExternal((payload && payload.url) || 'https://github.com/Su-borno7/Cinelab/releases'); } catch { /* ignore */ }
    close();
  };
  actions.append(later, primary);
  card.appendChild(actions);
}

function showUpdateReadyModal(payload) {
  const version = (payload && payload.version) || '?';
  openModal((card, close) => {
    openUpdateModal = { kind: 'ready', card, close, version };
    const origClose = close;
    close = () => { openUpdateModal = null; origClose(); };
    renderUpdateReadyCard(card, close, payload);
  }, () => { openUpdateModal = null; });
}

/** When the background download completes while its own progress prompt is on screen,
 *  re-render THAT modal into the ready state instead of queueing a second prompt the
 *  user must click through. Returns true when this call handled the event. */
function transitionOpenDownloadModalToReady(payload) {
  const version = (payload && payload.version) || '?';
  if ($('#modal-root').hidden) return false;
  if (!openUpdateModal || openUpdateModal.kind !== 'available' || openUpdateModal.version !== version) return false;
  const { card, close } = openUpdateModal;
  card.innerHTML = ''; // drops the progress bar/label; the download is done anyway
  renderUpdateReadyCard(card, close, payload);
  openUpdateModal = { kind: 'ready', card, close, version };
  return true;
}

/** Re-render the open download prompt as a failure with an installer link (bug 2). */
function failOpenUpdatePrompt(message) {
  // The download (if any) is dead — drop any queued "downloading" prompt for it,
  // so it can't resurface when whatever dialog is open closes.
  purgeQueuedUpdatePrompts((item) => item && item.kind === 'available');
  if (openUpdateModal && openUpdateModal.kind === 'available' && !$('#modal-root').hidden) {
    const { card, close, version } = openUpdateModal;
    card.innerHTML = '';
    card.appendChild(el('h2', null, 'Update failed'));
    card.appendChild(el('p', null, `Cinelab couldn’t download version ${version} in the background: ${message}`));
    card.appendChild(el('div', 'setting-hint', 'You can download the installer manually — your library and settings stay untouched.'));
    const actions = el('div', 'modal-actions');
    const dl = el('button', 'btn btn-ghost', 'Download installer');
    dl.onclick = () => { try { api.openExternal(`https://github.com/Su-borno7/Cinelab/releases`); } catch { /* ignore */ } close(); };
    const dismiss = el('button', 'btn btn-accent', 'Dismiss');
    dismiss.onclick = close;
    actions.append(dl, dismiss);
    card.appendChild(actions);
    return;
  }
  // No prompt open and none coming — keep the failure actionable instead of a bare error toast.
  toastWithAction(`Background update failed: ${message}`, 'Download installer',
    () => { try { api.openExternal('https://github.com/Su-borno7/Cinelab/releases'); } catch { /* ignore */ } },
    15000, 'Opening the releases page…');
}

function subscribeUpdateEvents() {
  try {
    if (typeof api.onUpdateAvailable === 'function') {
      api.onUpdateAvailable((payload) => {
        const version = payload && payload.version;
        if (!version || updatePromptSeen.has(`avail:${version}`)) return;
        updatePromptSeen.add(`avail:${version}`);
        requestShowUpdateModal('available', payload);
      });
    }
    if (typeof api.onUpdateError === 'function') {
      api.onUpdateError((payload) => {
        failOpenUpdatePrompt((payload && payload.message) || 'Unknown error');
      });
    }
    if (typeof api.onUpdateProgress === 'function') {
      api.onUpdateProgress((payload) => notifyUpdateProgress(payload || null));
    }
    if (typeof api.onUpdateReady === 'function') {
      api.onUpdateReady((payload) => {
        const version = payload && payload.version;
        if (!version || updatePromptSeen.has(`ready:${version}`)) return;
        updatePromptSeen.add(`ready:${version}`);
        requestShowUpdateModal('ready', payload);
      });
    }
  } catch (err) {
    console.warn('update events unavailable', err);
  }
}

/**
 * Backstop for events that raced the renderer's subscription at startup: the main
 * process buffers update:* events, but if those were missed entirely (e.g. window
 * hidden the whole time), pulling the current state on init still raises the prompt.
 * Idempotent — the same updatePromptSeen set guards re-shows.
 */
async function pullUpdateState() {
  try {
    if (typeof api.updatesGetState !== 'function') return;
    const s = await api.updatesGetState();
    if (!s) return;
    const current = s.current;
    if (s.downloaded && s.downloaded.version) {
      const key = `ready:${s.downloaded.version}`;
      if (!updatePromptSeen.has(key)) {
        updatePromptSeen.add(key);
        requestShowUpdateModal('ready', { version: s.downloaded.version, current, canSelfUpdate: true, url: s.url });
        return;
      }
    }
    if (s.available && s.available.version) {
      if (s.canSelfUpdate) {
        const key = `avail:${s.available.version}`;
        if (!updatePromptSeen.has(key)) {
          updatePromptSeen.add(key);
          requestShowUpdateModal('available', { version: s.available.version, current });
        }
      } else {
        const key = `ready:${s.available.version}`;
        if (!updatePromptSeen.has(key)) {
          updatePromptSeen.add(key);
          // Manual platforms never download anything — this IS the "update available" prompt.
          requestShowUpdateModal('ready', { version: s.available.version, current, canSelfUpdate: false, url: s.url });
        }
      }
    }
  } catch { /* never let a pull break init */ }
}

/** ffmpeg prints `Duration: HH:MM:SS.ss` on its stderr banner — the main process parses it
 *  and forwards it here. It is the only reliable duration for MKV/fMP4 streams whose probe
 *  came back without one, and it is what makes the seek bar work for transcoded videos. */
function subscribeTranscodeDuration() {
  try {
    if (typeof api.onTranscodeDuration !== 'function') return;
    api.onTranscodeDuration((payload) => {
      const url = payload && payload.url;
      const durationSec = payload && Number(payload.durationSec);
      if (!url || !Number.isFinite(durationSec) || durationSec <= 0) return;
      const upstream = player.current && player.current.url;
      if (player.transcode && upstream && url === upstream && player.transcode.durationSec !== durationSec) {
        player.transcode.durationSec = durationSec;
        updateTimeHud();
      }
    });
  } catch { /* optional */ }
}

/* ═══════════ init ═══════════ */
/**
 * The extension bridge is a JVM process that can take seconds to report its
 * port. Never let the first paint wait on it: render the route (Home paints
 * its loading state immediately), then refresh the bridge state in the
 * background. The 'bridge-ready' broadcast fills the screen in once the
 * startup reload finishes; watchBridgeUntilReady is a backstop so a missed
 * message can never leave the screen blank — it re-renders as soon as
 * providers report in.
 */
function watchBridgeUntilReady() {
  let attempts = 0;
  const MAX_ATTEMPTS = 40; // ~80 s at 2 s intervals, then give up quietly
  const tick = async () => {
    attempts += 1;
    if (attempts === 1) {
      try {
        // No enabled extensions — providers will never report in; don't poll for 80 s.
        const installed = api.plugins && api.plugins.list ? await api.plugins.list() : [];
        if (!Array.isArray(installed) || !installed.some((p) => p && p.enabled)) return;
      } catch { /* fall through and keep watching */ }
    }
    try {
      const ok = await refreshBridge();
      if (ok && state.providers.length > 0) {
        if (!$('#screen-home').hidden) renderHome(true);
        else if (!$('#screen-extensions').hidden) renderInstalled();
        return;
      }
    } catch { /* keep watching */ }
    if (attempts < MAX_ATTEMPTS) setTimeout(tick, 2000);
  };
  setTimeout(tick, 2000);
}

(async function init() {
  if (!api) {
    document.body.innerHTML = '<div class="empty-state"><h2>Preload failed</h2><p>window.cinelab is missing — restart the app.</p></div>';
    return;
  }
  try {
    await loadSettings();
    applySubtitleStyle(state.settings?.subtitleSize ?? 100, state.settings?.subtitleColor);
  } catch (err) { console.warn('settings load failed', err); }
  window.addEventListener('hashchange', renderRoute);

  // Optional: auto-update extensions on launch — surfaced, never silent:
  // updates raise a modal naming what changed; failures show an error toast.
  if (state.settings?.checkUpdatesOnLaunch) {
    api.plugins.updateAll()
      .then((results) => presentAutoExtensionUpdates(results))
      .catch((err) => toast(`Extension auto-update check failed: ${(err && err.message) || err}`, 'error'));
  }

  subscribeUpdateEvents();
  pullUpdateState();
  subscribeTranscodeDuration();
  syncMaximizeButton();
  renderRoute(); // renders current hash or defaults to home — paints immediately
  // Refresh the bridge pill / search chips behind the first paint; the Home
  // sweep re-checks the bridge itself and bridge-ready fills the rows in.
  refreshBridge();
  watchBridgeUntilReady();
})();
