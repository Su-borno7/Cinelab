'use strict';
/**
 * Cinelab — Electron entry point.
 *
 * Wires the main-process modules (store, extensions, bridge, proxy, downloads)
 * to the renderer over a narrow, explicit IPC surface. The renderer never gets
 * Node access; everything it needs goes through preload.js.
 */
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme, powerMonitor, Notification } = require('electron');

const { AppState, toPublicSettings } = require('./store');
const { ExtensionManager } = require('./extensions');
const { Bridge } = require('./bridge');
const { MediaProxy } = require('./proxy');
const { DownloadManager } = require('./downloads');
const { SourceHealthStore } = require('./sourceHealthStore');
const updateCheck = require('./updateCheck');
const { createAutoUpdater, RELEASES_URL } = require('./autoupdate');
const openSubtitles = require('./openSubtitles');
const transcodeUtil = require('./transcode');
const { Reachability } = require('./reachability');
const backupImport = require('./backupImport');
const tmdb = require('./tmdb');
const skip = require('./skip');
const trakt = require('./trakt');
const { mediaRoots, isInsideRoots } = require('./localMedia');
const { LruCache } = require('./cache');

const ACCENT = '#E50914';

let state = null;
let extensions = null;
let bridge = null;
let proxy = null;
let downloads = null;
let sourceHealth = null;
let reachability = null;

let mainWindow = null;
let pendingFirstOpenCredit = false; // set at startup; shown by ready-to-show so the dialog has a parent
let windowCreated = false;
let autoUpdaterManager = null;

const isDev = !app.isPackaged;

function getUserData() {
  return app.getPath('userData');
}

function getPluginsDir() {
  return path.join(getUserData(), 'extensions');
}

function getDownloadDir() {
  const configured = state && state.getSettings().downloadDir;
  return configured || path.join(app.getPath('downloads'), 'Cinelab');
}

/** Download folders previously configured (flag-kept) — recorded when the user switches. */
function notedDownloadDirs() {
  try {
    const raw = state && state.getFlag('downloadDirHistory', []);
    return (Array.isArray(raw) ? raw : []).map((d) => {
      try { return path.resolve(String(d)); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

/** Remember `dir` as a past download folder (bounded, deduped). */
function noteDownloadDir(dir) {
  try {
    if (!dir) return;
    const resolved = path.resolve(String(dir));
    const history = notedDownloadDirs();
    const merged = history.includes(resolved) ? history : [...history, resolved];
    state.setFlag('downloadDirHistory', merged.slice(-20));
  } catch { /* best effort — losing history only narrows the sandbox back */ }
}

/**
 * Roots local media may be served/probed/revealed from: the CURRENT download
 * folder, every folder the registry says a download was written to, and folders
 * remembered from previous settings. Switching the download folder no longer
 * orphans older downloads. Renderer never supplies roots — all are main-derived.
 */
function localMediaRoots() {
  const filePaths = [];
  try {
    if (downloads) {
      for (const job of downloads.list()) if (job && job.filePath) filePaths.push(job.filePath);
    }
  } catch { /* registry unreadable — fall back to current + history */ }
  let current = null;
  try { current = getDownloadDir(); } catch { current = null; }
  return mediaRoots({ current, history: notedDownloadDirs(), filePaths });
}

/** openPath/showItemInFolder may only ever touch a known download folder and app data. */
function allowedOpenRoots() {
  const roots = new Set(localMediaRoots());
  try { roots.add(path.resolve(getUserData())); } catch { /* ignore */ }
  return [...roots];
}

function pathWithinRoots(resolved, roots) {
  return isInsideRoots(resolved, roots);
}

/** Refuse to launch anything that could carry executable code — reveal, never run. */
const REFUSED_OPEN_EXTENSIONS = new Set([
  '.exe', '.msi', '.com', '.scr', '.bat', '.cmd', '.ps1', '.vbs', '.vbe', '.wsf', '.wsh', '.hta',
  '.sh', '.bash', '.zsh', '.app', '.appimage', '.dmg', '.pkg', '.deb', '.rpm', '.appx', '.msix',
  '.apk', '.jar', '.reg', '.lnk', '.url', '.desktop', '.cpl', '.gadget', '.application',
  '.js', '.jse', '.mjs', '.cjs', '.py', '.pl', '.rb', '.php',
]);

function refuseExecutable(resolved) {
  if (!fs.existsSync(resolved)) return null;
  try {
    if (fs.statSync(resolved).isDirectory()) return null; // opening a folder in the file manager is safe
  } catch { return 'Cannot inspect path'; }
  const ext = path.extname(resolved).toLowerCase();
  if (REFUSED_OPEN_EXTENSIONS.has(ext)) return 'Refusing to open an executable — use Show in folder instead';
  return null;
}

function createWindow() {
  windowCreated = true; // pre-window failures may surface a dialog; post-window noise stays in the console
  const initialTheme = state && state.getSettings().theme;
  nativeTheme.themeSource = (initialTheme === 'linen') ? 'light' : 'dark';

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#000000',
    frame: false,
    title: 'Cinelab',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    // First-open credit — parented to the main window so it is a proper
    // window-modal dialog instead of a free-floating system box.
    if (pendingFirstOpenCredit && mainWindow && !mainWindow.isDestroyed()) {
      pendingFirstOpenCredit = false;
      dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: 'Cinelab',
        message: 'Made with 💙 by Suborno',
        buttons: ['OK'],
        noLink: true,
      }).catch((err) => console.log('[first-open] credit dialog failed:', err && err.message ? err.message : err));
    }
  });
  mainWindow.on('maximize', () => mainWindow.webContents.send('window:maximized', true));
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('window:maximized', false));
  // did-finish-load fires for every navigation/reload; the renderer re-subscribes
  // its update handlers during init each time, so replaying the buffer is safe.
  mainWindow.webContents.on('did-finish-load', () => { rendererReady = true; flushUpdateEvents(); });
  mainWindow.webContents.on('did-start-navigation', (_e, _url, _inPlace, isMainFrame) => { if (isMainFrame !== false) rendererReady = false; });
  mainWindow.on('closed', () => { rendererReady = false; });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // The app is a local SPA — no legitimate navigation away from index.html exists.
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
}

// ---------------------------------------------------------------- IPC wiring

// Let the renderer know the provider set changed (startup reload, install/enable
// flows), so it can refresh instead of sitting on an empty "0 providers" screen.
const broadcastBridgeReady = () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('extensions:changed', 'bridge-ready');
};

function broadcastDownloads() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('downloads:update', downloads.list());
  }
}

/**
 * Background auto-update (Windows NSIS / Linux AppImage): checks on launch and
 * every hour it stays running, downloads in the background, and raises a prompt
 * the moment the update is detected and again once the download is ready.
 * Falls back to the GitHub release dialog (open the release page) when the
 * platform cannot self-update — macOS CI builds are unsigned, so Squirrel.Mac
 * would refuse the update.
 */
/** ffmpeg sidecar paths + cached availability (probed once per run). The probe
 *  cache is a bounded LRU (15-minute TTL inside LruCache) — a long session of
 *  seeking through many titles must not grow it without limit. */
const PROBE_CACHE_MAX = 200;
const PROBE_CACHE_TTL_MS = 15 * 60 * 1000;
const transcodeState = { paths: null, available: null, probeCache: new LruCache(PROBE_CACHE_MAX) };
function resolveTranscode() {
  if (!transcodeState.paths) {
    transcodeState.paths = transcodeUtil.resolveFfmpegPaths({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
      env: process.env,
      platform: process.platform,
    });
  }
  return transcodeState.paths;
}
async function transcodeAvailable() {
  resolveTranscode();
  if (transcodeState.available === null) {
    transcodeState.available = await transcodeUtil.ffmpegAvailable(transcodeState.paths.ffmpeg);
    console.log('[transcode] ffmpeg', transcodeState.available ? `available at ${transcodeState.paths.ffmpeg}` : 'NOT available — in-app audio transcoding disabled');
  }
  return transcodeState.available;
}

/** Fire-and-forget IPC to the renderer; false when no window can receive it. */
// Update events must never get lost just because the renderer hasn't subscribed
// yet (startup) or reloaded — the prompt the user sees depends on them. Buffer
// every one and replay them once the window reports finished loading.
const pendingUpdateEvents = [];
let rendererReady = false;

function sendUpdateToRenderer(channel, payload) {
  const event = { channel, payload };
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
    if (rendererReady) {
      try {
        mainWindow.webContents.send(channel, payload);
        return true;
      } catch { /* fall through to the buffer */ }
    }
    pendingUpdateEvents.push(event); // flush on did-finish-load
    return true;
  }
  // No window at all — keep the events for the next window/flush.
  pendingUpdateEvents.push(event);
  return false;
}

function flushUpdateEvents() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  const queued = pendingUpdateEvents.splice(0, pendingUpdateEvents.length);
  for (const { channel, payload } of queued) {
    try { mainWindow.webContents.send(channel, payload); } catch { /* renderer gone — re-buffer */ pendingUpdateEvents.push({ channel, payload }); }
  }
}

function initAutoUpdater() {
  if (autoUpdaterManager) return autoUpdaterManager;
  autoUpdaterManager = createAutoUpdater({
    isPackaged: !isDev,
    currentVersion: app.getVersion(),
    platform: process.platform,
    env: process.env,
    userDataDir: getUserData(),
    dialog,
    getWindow: () => mainWindow,
    openExternal: (url) => shell.openExternal(url),
    log: console,
    onUpdateAvailable: (version) => {
      sendUpdateToRenderer('update:available', { version, current: app.getVersion(), canSelfUpdate: true });
    },
    onUpdateProgress: (info) => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents && !mainWindow.webContents.isDestroyed()) {
        try { mainWindow.webContents.send('update:progress', info); } catch { /* transient — safe to drop */ }
      }
    },
    onUpdateReady: (info) => {
      const version = (info && info.version) || '?';
      return sendUpdateToRenderer('update:ready', {
        version,
        current: app.getVersion(),
        canSelfUpdate: true,
        url: `${RELEASES_URL}/tag/${'desktop-v'}${version}`,
      });
    },
    onUpdateError: (message) => {
      sendUpdateToRenderer('update:error', { message: String(message || 'unknown error') });
    },
  });
  return autoUpdaterManager; // null → caller falls back to updateCheck.js
}

// Last manual-path outcome — the renderer pulls this on startup so a discovery
// that happened before it finished loading still prompts.
let lastManualUpdate = null;

async function autoCheckUpdates() {
  try {
    const settings = state && state.getSettings ? state.getSettings() : null;
    if (!settings || !settings.checkUpdatesOnLaunch) return;
    const manager = initAutoUpdater();
    if (manager) {
      manager.start({ autoCheck: true });
      return;
    }
    const result = await updateCheck.checkForUpdates({
      userDataDir: getUserData(),
      currentVersion: app.getVersion(),
      platform: process.platform,
      auto: true,
    });
    if (!result || result.status !== 'update-available') return;
    lastManualUpdate = { version: result.version, current: result.current, url: result.url };
    if (sendUpdateToRenderer('update:ready', { version: result.version, current: result.current, canSelfUpdate: false, url: result.url })) return;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Update available',
      message: `Cinelab ${result.version} is available`,
      detail: `You have ${result.current}. “Download” opens the release page in your browser.`,
      buttons: ['Download', 'Later', 'Skip this version'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) shell.openExternal(result.url);
    else if (response === 2) updateCheck.setSkipped(getUserData(), result.version);
  } catch { /* auto-check must never disturb startup */ }
}

function registerIpc() {
  // --- app / window ----------------------------------------------------------
  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    accent: ACCENT,
    packaged: app.isPackaged,
    userData: getUserData(),
    pluginsDir: getPluginsDir(),
    downloadDir: getDownloadDir(),
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    node: process.versions.node,
    bridge: bridge.status(),
  }));

  ipcMain.handle('updates:check', async () => {
    // Preferred path: electron-updater (Windows/Linux AppImage) — downloads in
    // the background and reports update-available/update-ready. Falls back to a
    // read-only GitHub release check (Android-updater semantics, ETag caching +
    // 24h throttle in <userData>/update-check.json) where self-update is not
    // possible, e.g. unsigned macOS CI builds.
    const manager = initAutoUpdater();
    if (manager) return manager.checkManual();
    return updateCheck.checkForUpdates({
      userDataDir: getUserData(),
      currentVersion: app.getVersion(),
      platform: process.platform,
      auto: false,
    });
  });

  ipcMain.handle('updates:install', () => {
    // Single-click install once electron-updater has downloaded the update.
    const manager = initAutoUpdater();
    return manager ? manager.install() : false;
  });

  ipcMain.handle('transcode:available', () => transcodeAvailable());

  // Local media inputs are only ever absolute paths inside a known download folder —
  // the same sandbox as /local and /transcode. Never file:// URLs, never other roots.
  const LOCAL_MEDIA_EXT = new Set(['.mp4', '.m4v', '.mkv', '.webm', '.mov', '.avi', '.ts', '.m2ts', '.mts', '.m2t', '.ogv', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.wav', '.mpg', '.mpeg', '.wmv', '.flv', '.asf', '.3gp', '.divx', '.ogm']);
  function resolveLocalMediaTarget(target) {
    if (typeof target !== 'string' || !target) return null;
    const looksLocal = /^[a-zA-Z]:[\\/]/.test(target) || /^\\\\/.test(target) || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target);
    if (!looksLocal) return null; // scheme-bearing strings (http:, file:, …) are never local paths
    const resolved = path.resolve(target);
    if (!pathWithinRoots(resolved, localMediaRoots())) return null;
    const ext = path.extname(resolved).toLowerCase();
    if (!LOCAL_MEDIA_EXT.has(ext)) return null;
    let st = null;
    try { st = fs.statSync(resolved); } catch { return null; }
    return st.isFile() ? resolved : null;
  }

  ipcMain.handle('transcode:probe', async (_event, target, headers) => {
    const localPath = typeof target === 'string' && !/^https?:\/\//i.test(target) ? resolveLocalMediaTarget(target) : null;
    if (typeof target !== 'string' || (!/^https?:\/\//i.test(target) && !localPath)) {
      return { error: 'Only http(s) URLs or files inside a downloads folder can be probed' };
    }
    const input = localPath || target;
    const safeHeaders = headers && typeof headers === 'object' && !Array.isArray(headers) ? headers : {};
    const cached = transcodeState.probeCache.get(input);
    if (cached) return cached;
    const paths = resolveTranscode();
    // 8 s, not the 20 s default: the player only waits a few seconds for this anyway
    const result = await transcodeUtil.probeRemote(paths.ffprobe, { url: input, headers: localPath ? {} : safeHeaders, timeoutMs: 8000 });
    transcodeState.probeCache.set(input, result, PROBE_CACHE_TTL_MS);
    return result;
  });

  // Play a downloaded (or still-downloading) file inside the app: the loopback proxy
  // serves it to the player with Range support, so a growing fMP4 .part is playable
  // while the remux is still writing it. Restricted to known download folders.
  ipcMain.handle('proxy:localFile', (_event, target) => {
    if (typeof target !== 'string' || !target) return null;
    if (!proxy) return null;
    const resolved = path.resolve(target);
    if (!pathWithinRoots(resolved, localMediaRoots())) {
      return null; // never serve outside known download folders
    }
    let st;
    try { st = fs.statSync(resolved); } catch { return null; }
    if (!st.isFile()) return null;
    return proxy.localUrlFor(resolved);
  });

  ipcMain.handle('transcode:url', (_event, target, headers, ssSec, opts) => {
    const localPath = typeof target === 'string' && !/^https?:\/\//i.test(target) ? resolveLocalMediaTarget(target) : null;
    if (typeof target !== 'string' || (!/^https?:\/\//i.test(target) && !localPath)) {
      throw new Error('Only http(s) URLs or files inside a downloads folder can be transcoded');
    }
    if (!proxy || !proxy.transcode) throw new Error('Transcode sidecar is not available in this build');
    const safeHeaders = headers && typeof headers === 'object' && !Array.isArray(headers) ? headers : {};
    const audioIndex = opts && Number.isInteger(opts.audioIndex) ? opts.audioIndex : 0;
    const reEncodeVideo = !!(opts && opts.reEncodeVideo);
    return proxy.transcodeUrlFor(localPath || target, localPath ? {} : safeHeaders, ssSec, { audioIndex, reEncodeVideo });
  });

  ipcMain.handle('updates:get-state', () => {
    const manager = autoUpdaterManager; // created by the startup auto-check (or leave null)
    const autoState = manager && typeof manager.getState === 'function' ? manager.getState() : null;
    return {
      available: (autoState && autoState.available) || (lastManualUpdate ? { version: lastManualUpdate.version } : null),
      downloaded: autoState && autoState.downloaded ? autoState.downloaded : null,
      current: app.getVersion(),
      url: (lastManualUpdate && lastManualUpdate.url) || RELEASES_URL,
      canSelfUpdate: !!autoState,
    };
  });

  // --- subtitles: external file picker + OpenSubtitles search/download -------
  ipcMain.handle('subtitle:pickFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a subtitle file',
      filters: [
        { name: 'Subtitle files', extensions: ['srt', 'vtt', 'ass', 'ssa'] },
        { name: 'All files', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths || !result.filePaths[0]) return null;
    const filePath = result.filePaths[0];
    const stat = fs.statSync(filePath); // throws on unreadable path → invoke rejects → renderer toasts
    if (stat.size > openSubtitles.MAX_TEXT_BYTES) throw new Error('That file is too large to be a subtitle.');
    return { name: path.basename(filePath), text: fs.readFileSync(filePath, 'utf8') };
  });

  ipcMain.handle('opensubtitles:search', async (_event, params) => {
    try {
      const key = state.getSettings().openSubtitlesApiKey;
      const result = await openSubtitles.search({
        apiKey: key,
        query: params && params.query,
        season: params && params.season,
        episode: params && params.episode,
        year: params && params.year,
        languages: params && params.languages,
        userAgent: `Cinelab/${app.getVersion()}`,
      });
      return result;
    } catch (err) {
      return { status: 'error', message: (err && err.message) || String(err) };
    }
  });

  ipcMain.handle('opensubtitles:download', async (_event, params) => {
    try {
      const key = state.getSettings().openSubtitlesApiKey;
      return await openSubtitles.download({
        apiKey: key,
        fileId: params && params.fileId,
        userAgent: `Cinelab/${app.getVersion()}`,
      });
    } catch (err) {
      return { status: 'error', message: (err && err.message) || String(err) };
    }
  });

  ipcMain.handle('updates:skip', (_event, version) => {
    try {
      const manager = initAutoUpdater();
      if (manager && typeof manager.skipVersion === 'function') {
        // Cancels the in-flight download for this version and suppresses the
        // ready prompt + install-on-quit — skipping must mean skipped, not
        // "ask me again at quit time".
        manager.skipVersion(version).catch(() => { /* best effort */ });
        return true;
      }
      updateCheck.setSkipped(getUserData(), version);
      return true;
    } catch {
      return false;
    }
  });

  // Android backup import (CS3_Backup_*.txt → JSON). Only the datastore block is
  // read, only mapped folders are restored, tokens/accounts are never imported.
  ipcMain.handle('backup:import', async () => {
    if (!mainWindow || mainWindow.isDestroyed()) return { canceled: true };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Import Android backup (CS3_Backup_*.txt)',
      properties: ['openFile'],
      filters: [
        { name: 'Cinelab/CloudStream backup', extensions: ['txt', 'json'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true };
    const filePath = result.filePaths[0];
    let text;
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > 64 * 1024 * 1024) {
        return { ok: false, message: 'Backup file is larger than 64 MB — refusing to read it.' };
      }
      text = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      return { ok: false, message: `Couldn't read the file: ${(err && err.message) || err}` };
    }
    const plan = backupImport.analyzeBackup(text);
    if (!plan.ok) return { ok: false, message: plan.message };
    try {
      const applied = backupImport.applyImport({
        libraryGet: (k) => state.libraryGet(k),
        libraryUpsert: (e) => state.libraryUpsert(e),
        progressSet: (k, p, d, at) => state.progressSet(k, p, d, at),
        historyImport: (list) => state.historyImport(list),
      }, plan);
      return { ok: true, fileName: path.basename(filePath), ...applied, ...plan.stats };
    } catch (err) {
      console.error('[backup] import failed:', err);
      return { ok: false, message: `Import failed partway: ${(err && err.message) || err}` };
    }
  });

  ipcMain.handle('extensions:undoReachabilitySwitch', () => {
    if (reachability) reachability.undoAutoProxy();
    return { ok: true };
  });

  ipcMain.handle('app:openExternal', (_event, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) return shell.openExternal(url);
    return Promise.resolve();
  });

  ipcMain.handle('app:openPath', async (_event, target) => {
    if (typeof target !== 'string' || !target) return 'Invalid path';
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) return 'Path does not exist';
    if (!pathWithinRoots(resolved, allowedOpenRoots())) return 'Refusing to open a path outside the download and app data folders';
    const refused = refuseExecutable(resolved);
    if (refused) return refused;
    return shell.openPath(resolved); // '' on success, error message on failure
  });

  ipcMain.handle('app:showItemInFolder', (_event, target) => {
    if (typeof target !== 'string' || !target) return false;
    const resolved = path.resolve(target);
    if (!fs.existsSync(resolved)) return false;
    if (!pathWithinRoots(resolved, allowedOpenRoots())) return false; // reveal only inside the download and app data folders
    shell.showItemInFolder(resolved);
    return true;
  });

  ipcMain.handle('app:pickDownloadDir', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose download folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    // Keep the abandoned folder playable/revealable — older downloads still live there.
    noteDownloadDir(getDownloadDir());
    state.setSettings({ downloadDir: result.filePaths[0] });
    return result.filePaths[0];
  });

  ipcMain.handle('window:minimize', () => mainWindow && mainWindow.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize(); else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => mainWindow && mainWindow.close());
  ipcMain.handle('window:isMaximized', () => (mainWindow ? mainWindow.isMaximized() : false));
  ipcMain.handle('window:focusApp', () => {
    if (!mainWindow) return false;
    try {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      return true;
    } catch { return false; }
  });

  // --- settings ----------------------------------------------------------------
  ipcMain.handle('settings:get', () => toPublicSettings(state.getSettings()));
  ipcMain.handle('settings:set', (_event, patch) => {
    if (!patch || typeof patch !== 'object') return toPublicSettings(state.getSettings());
    const merged = state.setSettings(patch); // unknown keys are dropped by the store
    if (Object.prototype.hasOwnProperty.call(patch, 'theme') && merged.theme) {
      nativeTheme.themeSource = (merged.theme === 'linen') ? 'light' : 'dark';
    }
    return toPublicSettings(merged);
  });

  // --- discovery & tracking (TMDB Explore, skip segments, Trakt) --------------
  const emitTraktChanged = (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('trakt:changed', payload);
    }
  };

  ipcMain.handle('tmdb:status', async () => ({ hasKey: await tmdb.hasKey(state) }));
  ipcMain.handle('tmdb:list', (_event, payload) => tmdb.list(state, payload || {}));
  ipcMain.handle('tmdb:genres', (_event, payload) => tmdb.genres(state, payload || {}));
  ipcMain.handle('tmdb:discover', (_event, payload) => tmdb.discover(state, payload || {}));
  ipcMain.handle('tmdb:search', (_event, payload) => tmdb.search(state, payload || {}));
  ipcMain.handle('tmdb:resolve', (_event, payload) => tmdb.bestMatch(state, payload || {}));

  ipcMain.handle('skip:segments', (_event, payload) =>
    skip.segmentsForEpisode(state, payload || {}));

  ipcMain.handle('trakt:status', () => trakt.status(state));
  ipcMain.handle('trakt:signIn', (_event, start) =>
    trakt.beginDeviceSignIn(state, { onChanged: emitTraktChanged }));
  ipcMain.handle('trakt:signOut', async () => {
    await trakt.signOut(state);
    emitTraktChanged({ signedIn: false });
    return trakt.status(state);
  });
  ipcMain.handle('trakt:scrobble', (_event, payload) =>
    trakt.scrobbleStop(state, payload || {}));

  // --- repositories & extensions ------------------------------------------------
  ipcMain.handle('repos:list', () => extensions.listRepositories());
  ipcMain.handle('repos:add', (_event, url) => extensions.addRepository(url));
  ipcMain.handle('repos:remove', (_event, url) => extensions.removeRepository(url));
  ipcMain.handle('repos:setEnabled', (_event, url, enabled) => extensions.setRepositoryEnabled(url, enabled));
  ipcMain.handle('repos:catalog', () => ExtensionManager.catalog());
  ipcMain.handle('repos:addAll', () => extensions.addCatalogueAll());
  ipcMain.handle('repos:availablePlugins', (_event, opts) => extensions.availablePlugins(opts || {}));

  ipcMain.handle('plugins:listInstalled', () => extensions.listInstalled());
  ipcMain.handle('plugins:install', (_event, plugin, repoUrl) => extensions.install(plugin, repoUrl));
  ipcMain.handle('plugins:uninstall', (_event, id) => extensions.uninstall(id));
  ipcMain.handle('plugins:setEnabled', (_event, id, enabled) => extensions.setEnabled(id, enabled));
  ipcMain.handle('plugins:update', (_event, id) => extensions.update(id));
  ipcMain.handle('plugins:updateAll', () => extensions.updateAll());
  ipcMain.handle('plugins:installAll', (event, repoUrl) => {
    if (typeof repoUrl !== 'string' || !repoUrl) throw new Error('Invalid repository URL');
    return extensions.installAll(repoUrl, {
      onProgress: (p) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('extensions:installAllProgress', p);
        }
      },
    });
  });
  ipcMain.handle('plugins:installMissing', (event, repoUrl) => {
    if (typeof repoUrl !== 'string' || !repoUrl) throw new Error('Invalid repository URL');
    return extensions.installAll(repoUrl, {
      onlyMissing: true,
      onProgress: (p) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('extensions:installAllProgress', p);
        }
      },
    });
  });

  // Re-apply the enabled set to the bridge (extension API registers providers).
  ipcMain.handle('plugins:applyToBridge', async () => {
    const refs = extensions.enabledPluginPaths();
    let result;
    try {
      result = await bridge.reloadPlugins(refs);
    } catch (err) {
      result = { providers: [], failed: refs.map((r) => ({ internalName: r.internalName, error: String(err.message || err) })) };
    }
    broadcastBridgeReady();
    return result;
  });

  // --- bridge (extension API) -----------------------------------------------------
  ipcMain.handle('bridge:status', () => bridge.status());
  ipcMain.handle('bridge:providers', () => bridge.providers());
  ipcMain.handle('bridge:home', (_event, provider, page) => bridge.home(provider, page));
  ipcMain.handle('bridge:search', (_event, query, provider, page) => bridge.search(query, provider, page));
  ipcMain.handle('bridge:load', (_event, provider, url) => bridge.load(provider, url));
  ipcMain.handle('bridge:loadLinks', (_event, provider, data, episode) => bridge.loadLinks(provider, data, episode));

  // --- media proxy -------------------------------------------------------------------
  ipcMain.handle('proxy:media', (_event, target, headers) => {
    if (typeof target !== 'string' || !/^https?:\/\//i.test(target)) {
      throw new Error('Only http(s) media URLs can be proxied');
    }
    return proxy.urlFor(target, headers && typeof headers === 'object' ? headers : undefined);
  });

  // --- source health -----------------------------------------------------------
  ipcMain.handle('sourceHealth:getAll', () => ({
    health: sourceHealth.readHealth(),
    lastWorking: sourceHealth.readLastWorking(),
  }));
  ipcMain.handle('sourceHealth:record', (_event, payload) => {
    const provider = payload && payload.provider;
    const ok = !!(payload && payload.ok);
    if (ok) return sourceHealth.recordSuccess(provider, Number(payload.loadMs));
    return sourceHealth.recordFailure(provider);
  });
  ipcMain.handle('sourceLastWorking:get', (_event, cacheKey) => sourceHealth.cachedLastWorking(cacheKey));
  ipcMain.handle('sourceLastWorking:set', (_event, cacheKey, provider) => {
    sourceHealth.cacheLastWorking(cacheKey, provider);
    return true;
  });

  // --- library -----------------------------------------------------------------------
  ipcMain.handle('library:list', () => state.libraryList());
  ipcMain.handle('library:upsert', (_event, entry) => state.libraryUpsert(entry));
  ipcMain.handle('library:remove', (_event, key) => state.libraryRemove(key));
  ipcMain.handle('library:clear', () => state.libraryClear());
  ipcMain.handle('library:setLists', (_event, key, lists) => state.librarySetLists(key, lists));
  ipcMain.handle('collections:list', () => state.collectionsList());
  ipcMain.handle('collections:create', (_event, name) => state.collectionsCreate(name));
  ipcMain.handle('collections:rename', (_event, id, name) => state.collectionsRename(id, name));
  ipcMain.handle('collections:remove', (_event, id) => state.collectionsRemove(id));

  ipcMain.handle('progress:get', (_event, key) => state.progressGet(key));
  ipcMain.handle('progress:set', (_event, key, positionMs, durationMs) => state.progressSet(key, positionMs, durationMs));
  ipcMain.handle('progress:clear', (_event, key) => state.progressClear(key));
  ipcMain.handle('progress:list', () => state.progressList());

  ipcMain.handle('history:list', () => state.historyList());
  ipcMain.handle('history:add', (_event, query) => state.historyAdd(query));
  ipcMain.handle('history:clear', () => state.historyClear());
  ipcMain.handle('history:remove', (_event, query) => state.historyRemove(query));

  // --- downloads -----------------------------------------------------------------------
  ipcMain.handle('downloads:list', () => downloads.list());
  ipcMain.handle('downloads:enqueue', (_event, job) => {
    if (!job || typeof job.url !== 'string' || !/^https?:\/\//i.test(job.url)) {
      throw new Error('A valid http(s) media URL is required');
    }
    return downloads.enqueue(job);
  });
  ipcMain.handle('downloads:cancel', (_event, id) => downloads.cancel(id));
  ipcMain.handle('downloads:remove', (_event, id, opts) => downloads.remove(id, opts));
  ipcMain.handle('downloads:retry', (_event, id) => downloads.retry(id));
}

// ---------------------------------------------------------------- lifecycle

// Hardware acceleration must be disabled before the app is ready; read the
// setting straight from the store (it is populated synchronously by AppState).
try {
  const earlyState = new AppState(app.getPath('userData'));
  if (earlyState.getSettings().hardwareAcceleration === false) {
    app.disableHardwareAcceleration();
  }
} catch { /* unreadable settings — keep default acceleration */ }

/**
 * First-run seed (once per profile): enable only the verified community
 * repository — recloudstream/extensions — as a regular, removable repository.
 * Every other catalogue entry stays behind the explicit "Add all" button in
 * Discover. Fresh installs get this; existing profiles that already have repos
 * are left untouched. Network failures are not flagged, so the seed retries on
 * the next launch. Never blocks startup; extensions are never installed.
 */
async function seedVerifiedCatalogueRepo() {
  if (!state || !extensions) return;
  if (state.getFlag('catalogSeedV1')) return;
  try {
    const repos = state.repoList();
    const verified = ExtensionManager.catalog().find((s) => s.verified);
    if (verified && !repos.some((r) => r.url === verified.url)) {
      if (repos.length > 0) {
        // Existing profile with user-managed repos — respect that state.
        state.setFlag('catalogSeedV1', true);
        return;
      }
      await extensions.addRepository(verified.url);
      console.log('[catalog] seeded verified repository:', verified.url);
    }
    state.setFlag('catalogSeedV1', true);
  } catch (err) {
    console.log('[catalog] verified-repo seed failed (will retry next launch):', err && err.message ? err.message : err);
  }
}

// Set in before-quit — gates the bridge auto-recovery so we don't respawn the JVM during shutdown.
let appQuitting = false;

app.whenReady().then(async () => {
  process.on('uncaughtException', (err) => {
    console.error('[startup] uncaught exception:', err);
    if (!windowCreated) { try { dialog.showErrorBox('Cinelab failed to start', String((err && err.stack) || err)); } catch { /* no display */ } }
  });
  process.on('unhandledRejection', (err) => {
    console.error('[startup] unhandled rejection:', err);
    if (!windowCreated) { try { dialog.showErrorBox('Cinelab failed to start', String((err && err.stack) || err)); } catch { /* no display */ } }
  });
  state = new AppState(getUserData());
  sourceHealth = new SourceHealthStore(path.join(getUserData(), 'store'));

  // Reachability of raw.githubusercontent.com is probed in the background (5s
  // timeout, non-project-owned URL). It never blocks startup; jsDelivr is only
  // engaged automatically after 2 consecutive failures.
  reachability = new Reachability({
    stateFile: path.join(getUserData(), 'reachability.json'),
    onAutoProxy: () => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('extensions:changed', 'reachability-jsdelivr');
    },
  });

  extensions = new ExtensionManager({
    state,
    pluginsDir: getPluginsDir(),
    onChange: (eventName) => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('extensions:changed', eventName); },
    getSettings: () => state.getSettings(),
    reachability,
  });

  const broadcastTranscodeDuration = (url, durationSec) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try { mainWindow.webContents.send('transcode:duration', { url, durationSec }); } catch { /* window gone */ }
  };

  const broadcastTranscodeFail = (info) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try { console.error('[transcode] ffmpeg exited before first byte (ss=%s): %s', info && info.offset, info && info.tail); } catch { /* ignore */ }
    try { mainWindow.webContents.send('transcode:failed', info); } catch { /* window gone */ }
  };

  resolveTranscode();
  proxy = new MediaProxy({ transcode: { ffmpegPath: transcodeState.paths.ffmpeg }, onDuration: broadcastTranscodeDuration, onTranscodeFail: broadcastTranscodeFail, localRoots: () => localMediaRoots() });
  await proxy.start();
  transcodeAvailable().catch(() => {}); // log-and-cache in the background

  bridge = new Bridge({
    resourcesPath: isDev ? __dirname : process.resourcesPath,
    devBridgeDir: isDev ? process.env.CINELAB_BRIDGE_DIR || null : null,
    userDataDir: getUserData(),
    pluginsDir: getPluginsDir(),
    onLog: (line) => console.log('[bridge]', line),
  });

  const notifiedDone = new Set();
  const notifyDone = (job) => {
    if (!job || job.status !== 'done' || notifiedDone.has(job.id)) return;
    notifiedDone.add(job.id);
    if (notifiedDone.size > 200) notifiedDone.delete(notifiedDone.values().next().value);
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    // No notification while the user is already looking at the app — the
    // downloads screen shows the transition live.
    if (win && win.isFocused()) return;
    if (!Notification || !Notification.isSupported || !Notification.isSupported()) return;
    try {
      const n = new Notification({ title: 'Download complete', body: job.name || 'Cinelab', silent: false });
      n.on('click', () => { if (win) { win.show(); win.focus(); } });
      n.show();
    } catch (err) { console.log('[downloads] notification failed:', err && err.message ? err.message : err); }
  };
  downloads = new DownloadManager({
    getDownloadDir,
    onUpdate: (job) => { broadcastDownloads(); notifyDone(job); },
    stateFile: path.join(getUserData(), 'downloads.json'),
    // HLS/DASH remux jobs run through the bundled ffmpeg (`-c copy` → .mp4).
    getFfmpegPath: () => resolveTranscode().ffmpeg,
  });
  // Network sockets are commonly reset by Windows/Linux sleep. Stop requests before
  // suspend and resume their validator-checked .part files after the machine wakes.
  if (powerMonitor && typeof powerMonitor.on === 'function') {
    powerMonitor.on('suspend', () => { if (downloads) downloads.interruptActive(); });
    powerMonitor.on('resume', () => {
      const timer = setTimeout(() => { if (downloads) downloads.resumeInterrupted(); }, 2500);
      timer.unref?.();
    });
  }
  // Also recover jobs left interrupted by a previous app crash/restart.
  const recoverTimer = setTimeout(() => { if (downloads) downloads.resumeInterrupted(); }, 5000);
  recoverTimer.unref?.();

  registerIpc();
  createWindow();
  // One-time first-open credit. Flags live outside settings.json so the renderer
  // never sees or writes the marker. Suppressed under CINELAB_E2E (native dialog
  // can't be dismissed from Playwright's CDP-driven keyboard).
  if (!process.env.CINELAB_E2E && !state.getFlag('madeWithSubornoShownV1')) {
    state.setFlag('madeWithSubornoShownV1', true);
    pendingFirstOpenCredit = true; // shown by createWindow's ready-to-show handler, parented to mainWindow
  }
  seedVerifiedCatalogueRepo();
  if (!process.env.CINELAB_E2E) autoCheckUpdates(); // no update prompt may appear over the settings screen in E2E runs
  reachability.probeInBackground().then((ok) => {
    const s = reachability.status();
    console.log(`[reachability] raw.githubusercontent.com ${ok ? 'reachable' : 'unreachable'} — consecutive failures: ${s.consecutiveFailures}${s.forceRaw ? ', auto-proxy undone by user (raw pinned)' : ''}${s.autoProxied ? ', jsDelivr auto-active' : ''}`);
  }); // reachability probe — never blocks startup

  // If the bridge dies mid-session (e.g. a translation batch OOM-kills the JVM after a
  // repo install), restart it and re-apply the enabled set instead of leaving the pill
  // at "Bridge offline" until the app is relaunched. Give up after 3 tries in 10 minutes.
  const bridgeRecovery = { attempts: [] };
  bridge.onUnexpectedExit = () => {
    if (appQuitting) return;
    const now = Date.now();
    bridgeRecovery.attempts = bridgeRecovery.attempts.filter((t) => now - t < 10 * 60 * 1000);
    if (bridgeRecovery.attempts.length >= 3) {
      console.warn('[bridge] died too many times — not restarting automatically');
      return;
    }
    bridgeRecovery.attempts.push(now);
    console.warn(`[bridge] unexpected exit — restarting and re-applying plugins (attempt ${bridgeRecovery.attempts.length}/3)`);
    setTimeout(() => {
      if (appQuitting) return;
      bridge.start().then((ok) => {
        if (!ok) { broadcastBridgeReady(); return; }
        const refs = extensions.enabledPluginPaths();
        if (refs.length) {
          bridge.reloadPlugins(refs)
            .catch((err) => console.log('[bridge] recovery reload failed:', err))
            .finally(broadcastBridgeReady);
        } else {
          broadcastBridgeReady();
        }
      });
    }, 3000).unref();
  };

  // Load the enabled extension set in the background; the renderer starts on
  // built-in screens and fills in provider content when the bridge is ready.
  bridge.start().then((ok) => {
    if (!ok) { broadcastBridgeReady(); return; }
    const refs = extensions.enabledPluginPaths();
    if (refs.length) {
      bridge.reloadPlugins(refs)
        .catch((err) => console.log('[bridge] initial reload failed:', err))
        .finally(broadcastBridgeReady);
    } else {
      broadcastBridgeReady();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((err) => {
  // Startup died before the window came up — surface it instead of exiting headless.
  console.error('[startup] fatal:', err);
  if (!windowCreated) { try { dialog.showErrorBox('Cinelab failed to start', String((err && err.stack) || err)); } catch { /* no display */ } }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  appQuitting = true;
  try { if (bridge) bridge.stop(); } catch { /* ignore */ }
  try { if (proxy) proxy.stop(); } catch { /* ignore */ }
  try { if (downloads) downloads.flush(); } catch { /* ignore */ }
});