'use strict';
/**
 * Cinelab — JSON persistence layer.
 * All state lives in <userData>/store/*.json and is written atomically.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Store {
  constructor(file) {
    this.file = file;
    this.data = this._load();
    fs.mkdirSync(path.dirname(file), { recursive: true });
  }

  _load() {
    let raw = null;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err && err.code === 'ENOENT') return Object.create(null); // fresh profile — nothing to back up
      // Unreadable for any other reason: keep the file aside instead of
      // silently overwriting whatever is in it on the next save.
      this._backupCorrupt(err);
      return Object.create(null);
    }
    try {
      return normalizeMap(JSON.parse(raw));
    } catch (err) {
      this._backupCorrupt(err);
      return Object.create(null);
    }
  }

  /** Move an unreadable store file aside as <file>.corrupt-<timestamp> so it is never overwritten. */
  _backupCorrupt(cause) {
    try {
      const backup = `${this.file}.corrupt-${Date.now()}`;
      fs.renameSync(this.file, backup);
      console.warn(`[store] could not parse ${this.file} (${cause && cause.message ? cause.message : cause}); moved aside to ${backup}`);
    } catch (err) {
      console.warn(`[store] could not parse ${this.file} and backup failed:`, err && err.message ? err.message : err);
    }
  }

  save() {
    const tmp = this.file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  get(key, fallback) {
    return Object.prototype.hasOwnProperty.call(this.data, key) ? this.data[key] : fallback;
  }

  set(key, value) {
    if (!key || isUnsafeKey(key)) throw new Error(`Refusing unsafe store key: ${String(key)}`);
    this.data[key] = value;
    this.save();
    return value;
  }
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** Legacy theme values from pre-Netflix builds → current keys. */
const LEGACY_THEMES = { sky: 'premiere', dark: 'premiere', amoled: 'noir', glass: 'premiere', light: 'linen' };

/** Keys that must never be used as plain object property names (prototype pollution). */
function isUnsafeKey(key) {
  return key === '__proto__' || key === 'prototype' || key === 'constructor';
}

/** Copy a value as plain objects with dangerous keys dropped at every depth (untrusted JSON). */
function plainDeepCopy(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 24) return null; // absurd nesting — never deep-copy attacker payloads forever
  if (Array.isArray(value)) return value.map((item) => plainDeepCopy(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (isUnsafeKey(k)) continue;
    Object.defineProperty(out, k, { value: plainDeepCopy(v, depth + 1), enumerable: true, writable: true, configurable: true });
  }
  return out;
}

const LIST_NAME_MAX = 60;
const LIST_ID_MAX = 80;
const LISTS_PER_ENTRY_MAX = 100;

/** Normalize a custom-list name: collapse whitespace, trim, cap length. Returns null when empty. */
function sanitizeListName(name) {
  if (typeof name !== 'string') return null;
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, LIST_NAME_MAX).trim();
  return clean || null;
}

/** Normalize the `lists` array on a library entry: unique, safe, capped list ids. */
function sanitizeListIds(lists) {
  if (!Array.isArray(lists)) return [];
  const out = [];
  for (const raw of lists) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || id.length > LIST_ID_MAX || isUnsafeKey(id)) continue;
    if (/[\u0000-\u001f]/.test(id)) continue;
    if (!out.includes(id)) out.push(id);
    if (out.length >= LISTS_PER_ENTRY_MAX) break;
  }
  return out;
}

/** Settings that hold personal credentials — stripped from the payload sent to the renderer. */
const SENSITIVE_SETTING_KEYS = ['tmdbApiKey', 'animeSkipClientId', 'traktClientId', 'traktClientSecret', 'openSubtitlesApiKey'];

/** Normalize a key/value map to a null-prototype object, dropping unsafe keys outright. */
function normalizeMap(value) {
  const clean = Object.create(null);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Object.keys(value)) {
      if (isUnsafeKey(key)) continue;
      clean[key] = value[key];
    }
  }
  return clean;
}

/** What the renderer is allowed to see: every setting except personal credentials, plus booleans. */
function toPublicSettings(merged) {
  const publicSettings = Object.create(null);
  const mergedNorm = normalizeMap(merged);
  for (const [key, value] of Object.entries(mergedNorm)) publicSettings[key] = value;
  const secretSet = Object.create(null);
  for (const key of SENSITIVE_SETTING_KEYS) {
    secretSet[key] = !!(mergedNorm[key] && String(mergedNorm[key]).trim());
    delete publicSettings[key];
  }
  publicSettings.secretSet = normalizeMap(secretSet);
  return publicSettings;
}

const DEFAULT_SETTINGS = {
  accent: '#E50914',
  theme: 'premiere', // premiere | noir | linen
  defaultQuality: 'auto', // auto | highest | lowest
  rememberPosition: true,
  hardwareAcceleration: true,
  skipIntroSeconds: 0, // 0 = disabled
  autoplayNext: true,
  playPreRollIntro: true, // play the cinelab pre-roll ident before fresh playback (never on resume/autoplay/retry)
  downloadDir: null, // resolved at runtime
  language: 'en',
  reduceMotion: false,
  showAdult: false, // Android: enable_nsfw_on_providers_key — NSFW items hidden unless enabled
  adultExtensions: [], // plugin internalNames the user flagged as adult (hidden with showAdult off)
  subtitleSize: 100, // percent
  subtitleColor: '#FFFFFF',
  jsdelivrProxy: false,
  checkUpdatesOnLaunch: true, // Settings toggle labelled 'Check extension updates on launch'; also gates the desktop release prompt
  // Third-party discovery & tracking (ported from akashdh11's Cinelab).
  tmdbApiKey: '', // user-supplied free key from themoviedb.org — never baked in
  animeSkipClientId: '', // optional client id for AnimeSkip (https://anime-skip.com)
  skipIntroOutro: true, // fetch crowdsourced intro/outro segments while playing
  skipAuto: false, // auto-seek through segments instead of showing a button
  traktClientId: '', // user-registered Trakt app credentials (device flow)
  traktClientSecret: '',
  openSubtitlesApiKey: '', // user-supplied OpenSubtitles.com Consumers API key — enables in-player subtitle search
};

class AppState {
  constructor(userDataDir) {
    this.dir = path.join(userDataDir, 'store');
    this.settings = new Store(path.join(this.dir, 'settings.json'));
    this.library = new Store(path.join(this.dir, 'library.json')); // slug -> entry
    this.repos = new Store(path.join(this.dir, 'repositories.json')); // url -> repo record
    this.plugins = new Store(path.join(this.dir, 'plugins.json')); // filePath -> plugin record
    this.history = new Store(path.join(this.dir, 'search-history.json'));
    this.collections = new Store(path.join(this.dir, 'collections.json')); // id -> {id, name, createdAt}
    this.progress = new Store(path.join(this.dir, 'watch-progress.json')); // key -> {positionMs, durationMs, at}
    this.secrets = new Store(path.join(this.dir, 'secrets.json')); // oauth tokens etc. — never sent to the renderer via settings:get
    this.flags = new Store(path.join(this.dir, 'flags.json')); // one-shot internal markers (e.g. first-run seeds)
    this.defaults = DEFAULT_SETTINGS;
  }

  // --- One-shot flags (kept out of settings.json so they don't leak into settings:get) ---
  getFlag(key, fallback = false) {
    return this.flags.get(key, fallback);
  }

  setFlag(key, value) {
    return this.flags.set(key, value);
  }

  getSettings() {
    const merged = Object.assign(Object.create(null), DEFAULT_SETTINGS, this.settings.data);
    if (typeof merged.theme === 'string' && Object.prototype.hasOwnProperty.call(LEGACY_THEMES, merged.theme)) {
      merged.theme = LEGACY_THEMES[merged.theme];
      this.settings.data = merged;
      this.settings.save(); // one-time rewrite of legacy values
    }
    return merged;
  }

  setSettings(patch) {
    const allowed = Object.create(null);
    for (const [key, value] of Object.entries(patch || {})) {
      // Only known setting keys may be written — anything else the renderer sends is ignored.
      if (isUnsafeKey(key) || !Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) continue;
      allowed[key] = value;
    }
    const merged = Object.assign(this.getSettings(), allowed);
    this.settings.data = merged;
    this.settings.save();
    return merged;
  }

  // --- Secrets (OAuth tokens; kept out of the settings payload sent to the renderer) ---
  getSecret(key, fallback) {
    return this.secrets.get(key, fallback);
  }

  setSecret(key, value) {
    return this.secrets.set(key, value);
  }

  deleteSecret(key) {
    delete this.secrets.data[key];
    this.secrets.save();
  }

  // --- Library (bookmarks / continue watching) --------------------------------
  libraryList() {
    return Object.values(this.library.data).sort((a, b) => (b.lastTouched || 0) - (a.lastTouched || 0));
  }

  libraryGet(key) {
    if (!key || isUnsafeKey(key)) return null;
    return this.library.data[key] || null;
  }

  libraryUpsert(entry) {
    const key = entry && entry.key;
    if (!key || isUnsafeKey(key)) return null; // prototype-safe: refuse, never assign
    // Deep-copy only safe keys — a payload carrying own "__proto__"/"constructor"
    // properties (at any depth) would otherwise re-prototype the stored entry.
    const clean = plainDeepCopy(entry);
    const prev = plainDeepCopy(this.library.data[key] || {});
    const lastTouched = Number.isFinite(clean.lastTouched) ? clean.lastTouched : Date.now();
    this.library.data[key] = Object.assign({}, prev, clean, { lastTouched });
    this.library.save();
    return this.library.data[key];
  }

  libraryRemove(key) {
    if (!key || isUnsafeKey(key)) return;
    delete this.library.data[key];
    this.library.save();
  }

  libraryClear() {
    this.library.data = {};
    this.library.save();
  }

  /**
   * Replace a library entry's custom-list ids without touching lastTouched —
   * re-tagging a title must not reorder the library. Returns the updated entry
   * or null when the key is unknown.
   */
  librarySetLists(key, lists) {
    if (!key || isUnsafeKey(key)) return null;
    const entry = this.library.data[key];
    if (!entry) return null;
    const clean = sanitizeListIds(lists);
    if (clean.length) entry.lists = clean; else delete entry.lists;
    this.library.data[key] = entry;
    this.library.save();
    return this.library.data[key];
  }

  // --- Collections (custom lists for the library) ---------------------------
  collectionsList() {
    return Object.values(this.collections.data)
      .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      .map((c) => ({ id: c.id, name: c.name, createdAt: c.createdAt || 0 }));
  }

  /** Create (or return the existing case-insensitively matching) collection. */
  collectionsCreate(name) {
    const clean = sanitizeListName(name);
    if (!clean) return null;
    const lower = clean.toLowerCase();
    for (const c of Object.values(this.collections.data)) {
      if (c && typeof c.name === 'string' && c.name.toLowerCase() === lower) return c;
    }
    const id = `cl_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const rec = { id, name: clean, createdAt: Date.now() };
    this.collections.data[id] = rec;
    this.collections.save();
    return rec;
  }

  /** Rename a collection (name is display-only; entries reference the id). */
  collectionsRename(id, name) {
    if (typeof id !== 'string' || isUnsafeKey(id)) return null;
    const rec = this.collections.data[id];
    if (!rec) return null;
    const clean = sanitizeListName(name);
    if (!clean) return null;
    const lower = clean.toLowerCase();
    for (const c of Object.values(this.collections.data)) {
      if (c && c.id !== id && typeof c.name === 'string' && c.name.toLowerCase() === lower) return null; // name taken
    }
    rec.name = clean;
    this.collections.data[id] = rec;
    this.collections.save();
    return rec;
  }

  /** Delete a collection and strip its id from every library entry. */
  collectionsRemove(id) {
    if (typeof id !== 'string' || isUnsafeKey(id)) return { ok: false };
    delete this.collections.data[id];
    this.collections.save();
    let touched = 0;
    for (const key of Object.keys(this.library.data)) {
      const entry = this.library.data[key];
      if (entry && Array.isArray(entry.lists) && entry.lists.includes(id)) {
        const next = entry.lists.filter((x) => x !== id);
        if (next.length) entry.lists = next; else delete entry.lists;
        this.library.data[key] = entry;
        touched += 1;
      }
    }
    if (touched) this.library.save();
    return { ok: true };
  }

  // --- Watch progress -----------------------------------------------------------
  progressGet(key) {
    if (!key || isUnsafeKey(key)) return null;
    return this.progress.data[key] || null;
  }

  progressSet(key, positionMs, durationMs, at = Date.now()) {
    if (!key || isUnsafeKey(key)) return null;
    const atMs = Number.isFinite(at) ? at : Date.now();
    this.progress.data[key] = { positionMs, durationMs, at: atMs };
    this.progress.save();
    return this.progress.data[key];
  }

  progressClear(key) {
    if (!key || isUnsafeKey(key)) return;
    delete this.progress.data[key];
    this.progress.save();
  }

  /** All watch-progress records — needed for episodic titles, whose progress is
   *  stored under `<show key>::<season>::<episode>` and has no other index. */
  progressList() {
    return Object.entries(this.progress.data || {}).map(([key, v]) => ({
      key, positionMs: v.positionMs, durationMs: v.durationMs, at: v.at,
    }));
  }

  // --- Repositories -------------------------------------------------------------
  repoList() {
    return Object.values(this.repos.data).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  }

  repoAdd(repo) {
    if (!repo || !repo.url || isUnsafeKey(repo.url)) return null;
    this.repos.data[repo.url] = Object.assign({ addedAt: Date.now(), enabled: true }, repo);
    this.repos.save();
    return this.repos.data[repo.url];
  }

  repoRemove(url) {
    if (!url || isUnsafeKey(url)) return;
    delete this.repos.data[url];
    this.repos.save();
  }

  repoSetEnabled(url, enabled) {
    if (!url || isUnsafeKey(url)) return;
    if (this.repos.data[url]) {
      this.repos.data[url].enabled = !!enabled;
      this.repos.save();
    }
  }

  // --- Installed plugins ---------------------------------------------------------
  pluginList() {
    return Object.values(this.plugins.data);
  }

  pluginGet(id) {
    if (!id || isUnsafeKey(id)) return null;
    return this.plugins.data[id] || null;
  }

  pluginSet(plugin) {
    if (!plugin || !plugin.id || isUnsafeKey(plugin.id)) return null;
    this.plugins.data[plugin.id] = plugin;
    this.plugins.save();
    return plugin;
  }

  pluginRemove(id) {
    if (!id || isUnsafeKey(id)) return;
    delete this.plugins.data[id];
    this.plugins.save();
  }

  pluginSetEnabled(id, enabled) {
    if (!id || isUnsafeKey(id)) return;
    if (this.plugins.data[id]) {
      this.plugins.data[id].enabled = !!enabled;
      this.plugins.save();
    }
  }

  // --- Search history --------------------------------------------------------------
  historyList() {
    return Array.isArray(this.history.data.items) ? this.history.data.items : [];
  }

  historyAdd(query) {
    const q = String(query || '').trim();
    if (!q) return this.historyList();
    const items = [q].concat(this.historyList().filter((item) => item !== q)).slice(0, 24);
    this.history.data = { items };
    this.history.save();
    return items;
  }

  historyClear() {
    this.history.data = { items: [] };
    this.history.save();
  }

  /** Remove a single search-history entry (exact match). Returns the updated list. */
  historyRemove(query) {
    const q = String(query == null ? '' : query).trim();
    if (!q) return this.historyList();
    const items = this.historyList().filter((item) => item !== q);
    this.history.data = { items };
    this.history.save();
    return items;
  }

  /** Merge imported history (newest-first) with existing entries; imported wins ordering; capped at 24. */
  historyImport(listNewestFirst) {
    const incoming = Array.isArray(listNewestFirst) ? listNewestFirst : [];
    const seen = new Set();
    const merged = [];
    for (const raw of [...incoming, ...this.historyList()]) {
      const q = String(raw == null ? '' : raw).trim();
      if (!q) continue;
      const norm = q.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      merged.push(q);
      if (merged.length >= 24) break;
    }
    this.history.data = { items: merged };
    this.history.save();
    return merged;
  }
}

module.exports = { AppState, Store, sha256Hex, DEFAULT_SETTINGS, toPublicSettings, isUnsafeKey, SENSITIVE_SETTING_KEYS };
