'use strict';
/**
 * Cinelab — community extension & repository manager.
 *
 * Implements the community extension ecosystem (CloudStream-compatible):
 *   repository manifest:  { name, description?, manifestVersion: 1, pluginLists: [...], iconUrl? }
 *   plugin list (JSON):   [ { url, status, version, apiVersion, name, internalName,
 *                             authors?, description?, tvTypes?, language?, iconUrl?,
 *                             fileSize?, fileHash? /* "sha256-<hex>" *\/ } ]
 *   extension package:    .cs3  = zip(manifest.json + classes.dex)
 *
 * The dex bytecode cannot run on a desktop JVM directly; the Cinelab bridge
 * translates it (see bridge/). This module manages repos, download, verification
 * and installation — the same on-disk layout as the Android app — and hands the
 * enabled plugin set to the bridge for loading.
 */
const fs = require('fs');
const path = require('path');
const { fetchJson, fetchBuffer } = require('./http');
const { resolveRepoInput, isAllowedRepoUrl } = require('./repoInput');
const { sha256Hex } = require('./store');
const { compareVersions } = require('./version');
const { Reachability, isRawHost, applyJsdelivrProxy } = require('./reachability');

const STATUS_OK = 1;
const STATUS_SLOW = 2;
const STATUS_DOWN = 0;
const STATUS_BETA = 3;

const REPO_CACHE_TTL_MS = 15 * 60 * 1000;

/** HTTPS-only guard for every URL taken from a remote manifest. */
function assertHttpsUrl(url, what = 'plugin') {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    throw new Error(`Invalid ${what} URL: ${url}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS ${what} URL: ${url}`);
  }
  return parsed.href;
}

function sanitizeFileName(name) {
  const base = String(name || 'plugin').replace(/[/\\:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim();
  return base.length ? base : 'plugin';
}

function sanitizeRepoDir(url) {
  return sha256Hex(Buffer.from(String(url))).slice(0, 24);
}

function repoStatusOf(status) {
  switch (Number(status)) {
    case STATUS_OK: return 'ok';
    case STATUS_SLOW: return 'slow';
    case STATUS_DOWN: return 'down';
    case STATUS_BETA: return 'beta';
    default: return 'ok';
  }
}

class ExtensionManager {
  /**
   * @param {object} opts
   *   state: AppState (from store.js)
   *   pluginsDir: absolute dir where .cs3 files are stored (userData/Extensions)
   *   onChange: (eventName) => void  — notified when the installed set changes
   *   getSettings: () => settings object (for jsdelivr toggle)
   */
  constructor({ state, pluginsDir, onChange, getSettings, reachability }) {
    this.state = state;
    this.pluginsDir = pluginsDir;
    this.onChange = onChange || (() => {});
    this.getSettings = getSettings || (() => ({}));
    this._repoCache = new Map(); // url -> {at, repo}
    this._listCache = new Map(); // url -> {at, plugins}
    this.reachability = reachability || new Reachability({ onAutoProxy: () => this.onChange('reachability-jsdelivr') });
  }

  _userProxy() {
    return !!this.getSettings().jsdelivrProxy;
  }

  /**
   * Effective URL for an outgoing request. jsDelivr is used only when the user
   * enabled the setting OR raw failed twice in a row (any HTTP response counts
   * as alive — only timeouts/connection errors move the counter).
   */
  _effectiveUrl(url) {
    return this.reachability.resolveUrl(url, this._userProxy());
  }

  /**
   * Fetch through the reachability gate, recording the outcome for raw URLs.
   * fetcher = fetchJson(url, opts) or fetchBuffer(url, opts). HTTP error
   * responses (err.status set) count as reachable — the host answered.
   */
  async _gatedFetch(url, fetcher, opts) {
    const target = this._effectiveUrl(url);
    const raw = isRawHost(target);
    try {
      const result = await fetcher(target, opts);
      if (raw) this.reachability.noteFetchSuccess(url);
      return result;
    } catch (err) {
      if (raw) {
        if (err && err.status) this.reachability.noteFetchSuccess(url); // host answered — alive
        else this.reachability.noteFetchNetworkFailure(url);
      }
      throw err;
    }
  }

  async fetchRepository(url, { bypassCache = false } = {}) {
    // Defense in depth: only HTTPS manifests (or loopback HTTP for local dev).
    // Stored http:// repos from older builds fail closed with a clear message.
    if (!isAllowedRepoUrl(url)) {
      throw new Error('Repository must use HTTPS (this one was added over plain HTTP) — remove it and re-add with https://');
    }
    const now = Date.now();
    const cached = this._repoCache.get(url);
    if (!bypassCache && cached && now - cached.at < REPO_CACHE_TTL_MS) return cached.repo;
    const raw = await this._gatedFetch(url, fetchJson, { timeout: 20000 });
    if (!raw || !Array.isArray(raw.pluginLists) || typeof raw.name !== 'string') {
      throw new Error('Not a valid extension repository manifest (missing name/pluginLists)');
    }
    const pluginLists = [];
    for (const entry of raw.pluginLists) {
      try {
        pluginLists.push(assertHttpsUrl(String(entry), 'plugin list'));
      } catch (err) {
        console.warn('[extensions] skipping non-HTTPS plugin list in manifest:', err.message);
      }
    }
    const repo = {
      url,
      name: String(raw.name),
      description: raw.description != null ? String(raw.description) : '',
      iconUrl: raw.iconUrl != null ? String(raw.iconUrl) : null,
      manifestVersion: Number(raw.manifestVersion || 1),
      pluginLists,
    };
    this._repoCache.set(url, { at: now, repo });
    return repo;
  }

  async fetchPluginList(listUrl, { bypassCache = false } = {}) {
    const now = Date.now();
    const cached = this._listCache.get(listUrl);
    if (!bypassCache && cached && now - cached.at < REPO_CACHE_TTL_MS) return cached.plugins;
    let raw;
    try {
      raw = await this._gatedFetch(listUrl, fetchJson, { timeout: 20000 });
    } catch (err) {
      throw new Error(`Failed to load plugin list ${listUrl}: ${err.message}`);
    }
    const list = Array.isArray(raw) ? raw : [];
    const plugins = [];
    for (const item of list) {
      if (!item || typeof item.url !== 'string' || typeof item.name !== 'string') continue;
      try {
        assertHttpsUrl(item.url, 'plugin');
      } catch (err) {
        console.warn('[extensions] skipping plugin with non-HTTPS url:', err.message);
        continue;
      }
      plugins.push({
        url: item.url,
        status: Number.isFinite(item.status) ? item.status : STATUS_OK,
        version: Number.isFinite(item.version) ? item.version : 1,
        apiVersion: Number.isFinite(item.apiVersion) ? item.apiVersion : 1,
        name: item.name,
        internalName: String(item.internalName || item.name),
        authors: Array.isArray(item.authors) ? item.authors.map(String) : [],
        description: item.description != null ? String(item.description) : '',
        tvTypes: Array.isArray(item.tvTypes) ? item.tvTypes.map(String) : [],
        language: item.language != null ? String(item.language) : null,
        iconUrl: item.iconUrl != null ? String(item.iconUrl) : null,
        fileSize: Number.isFinite(item.fileSize) ? item.fileSize : null,
        fileHash: item.fileHash != null ? String(item.fileHash) : null,
      });
    }
    this._listCache.set(listUrl, { at: now, plugins });
    return plugins;
  }

  async fetchRepoPlugins(url, { bypassCache = false } = {}) {
    const repo = await this.fetchRepository(url, { bypassCache });
    const lists = await Promise.all(
      repo.pluginLists.map((listUrl) => this.fetchPluginList(listUrl, { bypassCache }).catch(() => []))
    );
    const seen = new Set();
    const plugins = [];
    for (const plugin of lists.flat()) {
      if (seen.has(plugin.internalName)) continue;
      seen.add(plugin.internalName);
      plugins.push(plugin);
    }
    return { repo, plugins };
  }

  // ---------------- Repositories (user-managed) -------------------------------

  async addRepository(input) {
    // accepts a URL, cloudstreamrepo:// / cs.repo links and shortcodes (cutt.ly, !py.md)
    const url = await resolveRepoInput(input);
    const repo = await this.fetchRepository(url, { bypassCache: true });
    this.state.repoAdd({ url: repo.url, name: repo.name, description: repo.description, iconUrl: repo.iconUrl, enabled: true });
    this.onChange('repos');
    return repo;
  }

  removeRepository(url) {
    this.state.repoRemove(url);
    // uninstall plugins that came from this repository (mirrors Android behaviour)
    const removed = [];
    for (const plugin of this.state.pluginList()) {
      if (plugin.repoUrl === url) {
        this._removePluginFiles(plugin);
        this.state.pluginRemove(plugin.id);
        removed.push(plugin.id);
      }
    }
    // Drop any cached plugin lists for this repo — otherwise a re-added repo
    // serves up-to-15-minute-old manifests as if they were fresh.
    const cachedRepo = this._repoCache.get(url);
    if (cachedRepo && cachedRepo.repo && Array.isArray(cachedRepo.repo.pluginLists)) {
      for (const listUrl of cachedRepo.repo.pluginLists) this._listCache.delete(listUrl);
    } else {
      // The repo manifest was not cached, so its list URLs are unknowable —
      // expire everything (misses refetch in seconds).
      this._listCache.clear();
    }
    this._repoCache.delete(url);
    this.onChange('repos');
    return { removed };
  }

  setRepositoryEnabled(url, enabled) {
    this.state.repoSetEnabled(url, enabled);
    this.onChange('repos');
  }

  listRepositories() {
    return this.state.repoList().map((repo) => Object.assign({ status: 'ok' }, repo));
  }

  /** Available plugins across all enabled repositories, merged with installed state. */
  async availablePlugins({ bypassCache = false } = {}) {
    const installed = new Map(this.state.pluginList().map((p) => [p.internalName, p]));
    const result = [];
    for (const repo of this.state.repoList()) {
      if (!repo.enabled) continue;
      try {
        const { plugins } = await this.fetchRepoPlugins(repo.url, { bypassCache });
        for (const plugin of plugins) {
          const local = installed.get(plugin.internalName) || null;
          installed.delete(plugin.internalName);
          result.push({
            repo: { url: repo.url, name: repo.name, iconUrl: repo.iconUrl },
            plugin,
            status: repoStatusOf(plugin.status),
            installed: !!local,
            installedVersion: local ? local.version : null,
            updateAvailable: !!local && compareVersions(plugin.version, local.version) > 0,
            enabled: local ? local.enabled : false,
          });
        }
      } catch (err) {
        result.push({ repo: { url: repo.url, name: repo.name, iconUrl: repo.iconUrl }, error: String(err.message || err), plugin: null });
      }
    }
    // plugins from repos that are now disabled/removed: still show as installed
    for (const orphan of installed.values()) {
      result.push({
        repo: { url: orphan.repoUrl, name: '(removed repository)', iconUrl: null },
        plugin: null,
        orphan: { internalName: orphan.internalName, name: orphan.name, version: orphan.version },
        installed: true,
        enabled: orphan.enabled,
        updateAvailable: false,
      });
    }
    return result;
  }

  listInstalled() {
    return this.state.pluginList();
  }

  // ---------------- Plugins (installed) -----------------------------------------

  _pluginDirFor(repoUrl) {
    return path.join(this.pluginsDir, sanitizeRepoDir(repoUrl));
  }

  _pluginPath(repoUrl, internalName) {
    return path.join(this._pluginDirFor(repoUrl), sanitizeFileName(internalName) + '.cs3');
  }

  _removePluginFiles(plugin) {
    try { fs.rmSync(plugin.filePath, { force: true }); } catch { /* best effort */ }
    try {
      const dir = path.dirname(plugin.filePath);
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch { /* best effort */ }
  }

  async install(pluginRef, repoUrl, { notify = true } = {}) {
    if (!pluginRef || typeof repoUrl !== 'string' || !repoUrl) {
      throw new Error('Invalid plugin reference');
    }
    // The download URL and metadata always come from the repository manifest,
    // never from the caller: a compromised renderer (or a hand-crafted IPC
    // payload) must not be able to point the installer at an arbitrary URL.
    // The manifest is re-fetched fresh so a stale list cannot be replayed.
    const internalName = String(pluginRef.internalName || pluginRef.id || '');
    if (!internalName) throw new Error('Invalid plugin reference');
    const { plugins } = await this.fetchRepoPlugins(repoUrl, { bypassCache: true });
    const plugin = plugins.find((p) => p.internalName === internalName);
    if (!plugin) {
      throw new Error(`Plugin ${internalName} was not found in repository ${repoUrl}. Refresh the list and try again.`);
    }
    return this._installResolved(plugin, repoUrl, { notify });
  }

  /**
   * Install an already-resolved manifest entry (fetched fresh by the caller).
   * Shares every security property with install(): HTTPS-only download, hash
   * verification, on-disk layout, install record. `notify:false` lets callers
   * batch many installs behind a single change notification.
   */
  async _installResolved(plugin, repoUrl, { notify = true } = {}) {
    const downloadUrl = assertHttpsUrl(plugin.url, 'plugin');
    const repo = this.state.repoList().find((r) => r.url === repoUrl);
    const prev = this.state.pluginGet(plugin.internalName);
    const filePath = this._pluginPath(repoUrl, plugin.internalName);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });

    const buffer = await this._gatedFetch(downloadUrl, fetchBuffer, { timeout: 120000, maxBytes: MAX_PLUGIN_BYTES });
    if (plugin.fileHash && typeof plugin.fileHash === 'string') {
      const expected = plugin.fileHash.replace(/^sha256-/i, '').toLowerCase();
      const actual = sha256Hex(buffer);
      if (expected && expected !== actual) {
        throw new Error(`Extension hash mismatch for ${plugin.name} (expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…). Refusing to install.`);
      }
    }
    const tmp = filePath + '.part';
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, filePath);

    const record = {
      id: plugin.internalName,
      internalName: plugin.internalName,
      name: plugin.name,
      version: plugin.version,
      apiVersion: plugin.apiVersion,
      language: plugin.language,
      tvTypes: plugin.tvTypes,
      description: plugin.description,
      iconUrl: plugin.iconUrl,
      authors: plugin.authors,
      repoUrl,
      repoName: repo ? repo.name : repoUrl,
      filePath,
      fileSize: buffer.length,
      sha256: sha256Hex(buffer),
      // Updates/reinstalls must not re-enable a plugin the user turned off.
      enabled: prev ? prev.enabled !== false : true,
      installedAt: Date.now(),
    };
    this.state.pluginSet(record);
    if (notify) this.onChange('plugins');
    return record;
  }

  /**
   * Download all extensions listed in a repository — the PC analogue of
   * Android's per-repository "Download all" (DownloadPluginsInRepository), but
   * with desktop semantics chosen by the user: every listed extension is
   * (re)installed, including ones already installed. The manifest is fetched
   * fresh once; installs run sequentially and a single bad extension never
   * aborts the batch. `onProgress({ repoUrl, done, total })` fires after each
   * attempt. Returns { total, installed, failed: [{ name, error }] }.
   * Note: no NSFW filtering — the desktop Discover list is not NSFW-filtered
   * either.
   */
  async installAll(repoUrl, { onProgress, onlyMissing = false } = {}) {
    if (typeof repoUrl !== 'string' || !repoUrl) throw new Error('Invalid repository URL');
    const { plugins } = await this.fetchRepoPlugins(repoUrl, { bypassCache: true });
    let targets = plugins;
    if (onlyMissing) {
      const installed = new Set(this.state.pluginList().map((p) => p.internalName));
      targets = plugins.filter((p) => !installed.has(p.internalName));
    }
    const results = [];
    for (const plugin of targets) {
      try {
        await this._installResolved(plugin, repoUrl, { notify: false }); // metadata comes from the freshly fetched manifest
        results.push({ name: plugin.name || plugin.internalName, ok: true });
      } catch (err) {
        results.push({ name: plugin.name || plugin.internalName, ok: false, error: String(err && err.message ? err.message : err) });
      }
      if (typeof onProgress === 'function') {
        try { onProgress({ repoUrl, done: results.length, total: targets.length }); } catch { /* progress must not break the batch */ }
      }
    }
    if (results.some((r) => r.ok)) this.onChange('plugins'); // one notification for the whole batch
    const failed = results.filter((r) => !r.ok);
    return { total: targets.length, installed: results.length - failed.length, failed };
  }

  async uninstall(id) {
    const plugin = this.state.pluginGet(id);
    if (plugin) {
      this._removePluginFiles(plugin);
      this.state.pluginRemove(id);
      this.onChange('plugins');
    }
    return { ok: true };
  }

  setEnabled(id, enabled) {
    this.state.pluginSetEnabled(id, enabled);
    this.onChange('plugins');
  }

  async update(id) {
    const plugin = this.state.pluginGet(id);
    if (!plugin) throw new Error('Plugin not installed');
    const { plugins } = await this.fetchRepoPlugins(plugin.repoUrl, { bypassCache: true });
    const latest = plugins.find((p) => p.internalName === plugin.internalName);
    if (!latest) throw new Error(`${plugin.name} no longer exists in its repository`);
    if (compareVersions(latest.version, plugin.version) <= 0) return { updated: false, plugin };
    const installed = await this.install(latest, plugin.repoUrl); // keeps the plugin's enabled state, overwrites the record otherwise
    return { updated: true, plugin: installed };
  }

  async updateAll() {
    // Fetch each repository manifest ONCE for the whole batch — previously every
    // plugin re-downloaded its repo's manifest (94 extensions ⇒ 94 manifest loads),
    // which made Update all appear to hang. Uses the freshly fetched manifest for
    // the install itself, exactly like installAll.
    const manifests = new Map(); // repoUrl -> { plugins } | { error }
    const results = [];
    for (const plugin of this.state.pluginList()) {
      try {
        let entry = manifests.get(plugin.repoUrl);
        if (!entry) {
          try {
            const { plugins } = await this.fetchRepoPlugins(plugin.repoUrl, { bypassCache: true });
            entry = { plugins };
          } catch (err) {
            entry = { error: err };
          }
          manifests.set(plugin.repoUrl, entry);
        }
        if (entry.error) throw entry.error;
        const latest = entry.plugins.find((p) => p.internalName === plugin.internalName);
        if (!latest) throw new Error(`${plugin.name} no longer exists in its repository`);
        if (compareVersions(latest.version, plugin.version) <= 0) { results.push({ updated: false, plugin }); continue; }
        const installed = await this._installResolved(latest, plugin.repoUrl, { notify: false });
        results.push({ updated: true, plugin: installed });
      } catch (err) {
        results.push({ updated: false, error: String(err && err.message ? err.message : err), id: plugin.id, name: plugin.name || plugin.internalName });
      }
    }
    this.onChange('plugins');
    return results;
  }

  /** Payload for the bridge: the set of enabled plugins to load. */
  enabledPluginPaths() {
    return this.state.pluginList().filter((p) => p.enabled && fs.existsSync(p.filePath)).map((p) => ({
      internalName: p.internalName,
      filePath: p.filePath,
    }));
  }

  /** Built-in catalogue of community repositories (verified entries first). */
  static catalog() {
    try {
      const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, 'catalog.json'), 'utf8'));
      return (catalog.sources || []).slice().sort((a, b) => Number(!!b.verified) - Number(!!a.verified));
    } catch {
      return [];
    }
  }

  /**
   * Offline bulk-add of the built-in catalogue (used by the "Add all" button).
   * Writes repository entries straight to the store without fetching manifests —
   * entries are loaded and validated lazily like any repository, on next open.
   * Returns a summary for the renderer. No-ops for repositories already present.
   */
  addCatalogueAll() {
    const catalog = ExtensionManager.catalog();
    const existing = new Set(this.state.repoList().map((r) => r.url));
    let added = 0;
    let skipped = 0;
    for (const source of catalog) {
      if (existing.has(source.url)) { skipped += 1; continue; }
      this.state.repoAdd({
        url: source.url,
        name: source.name || source.url,
        description: source.description || '',
        iconUrl: source.iconUrl || null,
        enabled: true,
      });
      added += 1;
    }
    if (added) this.onChange('repos');
    return { added, skipped, total: catalog.length };
  }

  async catalogInfo(url) {
    return this.fetchRepository(url);
  }
}

const MAX_PLUGIN_BYTES = 128 * 1024 * 1024;

module.exports = { ExtensionManager, sanitizeFileName, applyJsdelivrProxy, assertHttpsUrl, STATUS_OK, STATUS_SLOW, STATUS_DOWN, STATUS_BETA };
