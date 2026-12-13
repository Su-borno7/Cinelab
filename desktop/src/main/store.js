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
      if (err && err.code === 'ENOENT') return {}; // fresh profile — nothing to back up
      // Unreadable for any other reason: keep the file aside instead of
      // silently overwriting whatever is in it on the next save.
      this._backupCorrupt(err);
      return {};
    }
    try {
      return JSON.parse(raw);
    } catch (err) {
      this._backupCorrupt(err);
      return {};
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

const DEFAULT_SETTINGS = {
  accent: '#E50914',
  theme: 'premiere', // premiere | noir | linen
  defaultQuality: 'auto', // auto | highest | lowest
  rememberPosition: true,
  hardwareAcceleration: true,
  skipIntroSeconds: 0, // 0 = disabled
  autoplayNext: true,
  downloadDir: null, // resolved at runtime
  language: 'en',
  reduceMotion: false,
  showAdult: false, // Android: enable_nsfw_on_providers_key — NSFW items hidden unless enabled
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
};

class AppState {
  constructor(userDataDir) {
    this.dir = path.join(userDataDir, 'store');
    this.settings = new Store(path.join(this.dir, 'settings.json'));
    this.library = new Store(path.join(this.dir, 'library.json')); // slug -> entry
    this.repos = new Store(path.join(this.dir, 'repositories.json')); // url -> repo record
    this.plugins = new Store(path.join(this.dir, 'plugins.json')); // filePath -> plugin record
    this.history = new Store(path.join(this.dir, 'search-history.json'));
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
    const merged = Object.assign({}, DEFAULT_SETTINGS, this.settings.data);
    if (LEGACY_THEMES[merged.theme]) {
      merged.theme = LEGACY_THEMES[merged.theme];
      this.settings.data = merged;
      this.settings.save(); // one-time rewrite of legacy values
    }
    return merged;
  }

  setSettings(patch) {
    const merged = Object.assign(this.getSettings(), patch || {});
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
    return this.library.data[key] || null;
  }

  libraryUpsert(entry) {
    const key = entry.key;
    const prev = this.library.data[key] || {};
    const lastTouched = entry && Number.isFinite(entry.lastTouched) ? entry.lastTouched : Date.now();
    this.library.data[key] = Object.assign(prev, entry, { lastTouched });
    this.library.save();
    return this.library.data[key];
  }

  libraryRemove(key) {
    delete this.library.data[key];
    this.library.save();
  }

  libraryClear() {
    this.library.data = {};
    this.library.save();
  }

  // --- Watch progress -----------------------------------------------------------
  progressGet(key) {
    return this.progress.data[key] || null;
  }

  progressSet(key, positionMs, durationMs, at = Date.now()) {
    if (!key) return null;
    const atMs = Number.isFinite(at) ? at : Date.now();
    this.progress.data[key] = { positionMs, durationMs, at: atMs };
    this.progress.save();
    return this.progress.data[key];
  }

  progressClear(key) {
    delete this.progress.data[key];
    this.progress.save();
  }

  // --- Repositories -------------------------------------------------------------
  repoList() {
    return Object.values(this.repos.data).sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  }

  repoAdd(repo) {
    this.repos.data[repo.url] = Object.assign({ addedAt: Date.now(), enabled: true }, repo);
    this.repos.save();
    return this.repos.data[repo.url];
  }

  repoRemove(url) {
    delete this.repos.data[url];
    this.repos.save();
  }

  repoSetEnabled(url, enabled) {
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
    return this.plugins.data[id] || null;
  }

  pluginSet(plugin) {
    this.plugins.data[plugin.id] = plugin;
    this.plugins.save();
    return plugin;
  }

  pluginRemove(id) {
    delete this.plugins.data[id];
    this.plugins.save();
  }

  pluginSetEnabled(id, enabled) {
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

module.exports = { AppState, Store, sha256Hex, DEFAULT_SETTINGS };
