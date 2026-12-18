'use strict';
/**
 * Cinelab — background auto-update backed by electron-updater.
 *
 * The GitHub release (Su-borno7/Cinelab) is the update feed. electron-builder
 * emits latest.yml / latest-linux.yml (and .blockmap files for differential
 * downloads) at package time because package.json sets build.publish to the
 * GitHub repo; release-desktop.yml uploads those files alongside the
 * installers so the updater can find them. Because the repo also publishes
 * android-v* releases, discovery is desktop-v*-specific (see updateCheck.js)
 * and electron-updater is pointed at the exact tag's asset directory —
 * never at the repo-wide "latest release".
 *
 * Supported where an update can actually be applied without the user
 * re-downloading an installer by hand:
 *   Windows (NSIS)  — yes, differential updates, unsigned OK
 *   Linux AppImage  — yes, when running from an AppImage (APPIMAGE env set)
 *   macOS           — NO: CI builds are unsigned/unnotarized and Squirrel.Mac
 *                     refuses unsigned updates, so macOS keeps the manual
 *                     "Download installer" flow (updateCheck.js fallback)
 *   anything else   — manual fallback
 *
 * Behaviour contract:
 *  - autoDownload: the check on launch (and every hour while running) downloads in the
 *    background instead of nagging; when the download finishes a single
 *    "Restart to install" prompt is shown (one click to install).
 *  - "Later" dismisses the prompt; the update still installs on next quit
 *    because autoInstallOnAppQuit is left at its default (true).
 *  - Every failure in the auto path is silent (log only). Manual checks
 *    surface the error text; callers fall back to the release page.
 *  - app.isPackaged is required — in dev the updater is a no-op (null).
 */
const updateCheck = require('./updateCheck');
const { compareVersions } = require('./version');

const CHECK_INTERVAL_MS = 60 * 60 * 1000; // launch + every hour while running
const CHECK_TIMEOUT_MS = 15_000;
const RELEASES_URL = 'https://github.com/Su-borno7/Cinelab/releases';
const TAG_PREFIX = 'desktop-v';
// The repo publishes BOTH android-v* and desktop-v* releases, and GitHub's
// "latest release" is repo-wide — so the built-in GitHub provider would chase
// Android releases. Instead, desktop-v* discovery is done here (same semantics
// as the legacy check: non-draft/non-prerelease, platform installer required,
// semver compare, 1h throttle, skip-version), and electron-updater is pointed
// at the exact tag's asset directory via the generic provider.

/** Platforms where electron-updater can apply an update in-place. */
function autoUpdateSupported(platform = process.platform, env = process.env) {
  if (platform === 'win32') return true;
  if (platform === 'linux') return !!env.APPIMAGE; // only inside an AppImage runtime
  return false; // darwin (unsigned CI builds) and everything else → manual path
}

/**
 * Create the updater. Returns null when this build cannot self-update
 * (unpackaged, unsupported platform, or electron-updater failed to load) —
 * callers should fall back to the updateCheck.js release-page flow.
 *
 * deps (all injectable for tests):
 *   isPackaged, currentVersion, platform, env, userDataDir, dialog, getWindow,
 *   openExternal, log, autoUpdater (default: require('electron-updater').autoUpdater),
 *   discover (default: updateCheck.checkForUpdates with userDataDir),
 *   onUpdateAvailable(version): optional — notified when a background download starts
 *   onUpdateReady(info): optional — notified instead of the native restart dialog;
 *     return false to fall back to the native dialog (renderer unreachable)
 *   onUpdateProgress(info): optional — { bytesPerSecond, percent, transferred, total }
 *     pushed while the background download runs (electron-updater's download-progress)
 *   onUpdateError(message): optional — fired on any updater error (failed check, failed
 *     or interrupted download). The background download can fail AFTER the
 *     update:available prompt was shown; without this the prompt would sit on its
 *     last progress line forever.
 */
function createAutoUpdater(deps = {}) {
  const {
    isPackaged,
    currentVersion,
    platform = process.platform,
    env = process.env,
    userDataDir = null,
    dialog = null,
    getWindow = () => null,
    openExternal = () => Promise.resolve(),
    log = console,
    onUpdateAvailable = null,
    onUpdateReady = null,
    onUpdateProgress = null,
    onUpdateError = null,
  } = deps;

  if (!isPackaged) return null;
  if (!autoUpdateSupported(platform, env)) return null;

  let autoUpdater = deps.autoUpdater;
  if (!autoUpdater) {
    try {
      autoUpdater = require('electron-updater').autoUpdater;
    } catch (err) {
      (log.warn || log.error || (() => {}))('[autoupdate] electron-updater unavailable:', (err && err.message) || err);
      return null;
    }
  }
  const readSkipped = () => {
    try {
      const raw = userDataDir ? require('fs').readFileSync(require('path').join(userDataDir, 'update-check.json'), 'utf8') : null;
      const cache = raw ? JSON.parse(raw) : null;
      return cache && typeof cache.skippedVersion === 'string' ? cache.skippedVersion : null;
    } catch { return null; }
  };
  const discover = deps.discover || (userDataDir
    ? (auto) => updateCheck.checkForUpdates({ userDataDir, currentVersion, platform, auto })
    : async () => ({ status: 'error', message: 'userDataDir is required for update discovery' }));

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // "Later" still installs on next quit
  autoUpdater.logger = {
    info: (...a) => log.log && log.log('[autoupdate]', ...a),
    warn: (...a) => log.warn && log.warn('[autoupdate]', ...a),
    error: (...a) => log.error && log.error('[autoupdate]', ...a),
    debug: () => {},
  };

  // Session state shared with the manual Settings flow.
  const isSkippedMarked = (version) => {
    const bare = String(version || '');
    return session.skippedVersions.has(bare) || readSkipped() === bare;
  };
  const session = {
    downloaded: null,      // { version } once an update sits ready to install
    available: null,       // { version } once an update is known (downloading)
    lastError: null,       // message from the last failed check/download
    interval: null,
    cancellationToken: null, // from the in-flight check — electron-updater has no cancelDownload()
    skippedVersions: new Set(), // this session's skips; belt & braces next to the on-disk mark
    skipGeneration: 0,       // bumped on EVERY skipVersion() — distinguishes a pre-existing skip from one made during a check
    manualRecheckVersion: null, // set only when a MANUAL check is allowed to download a pre-skipped build; consumed at update-downloaded, revoked on error/new skip
  };

  let promptOpen = false;
  async function promptRestart() {
    if (promptOpen) return;
    promptOpen = true;
    try {
      if (typeof onUpdateReady === 'function') {
        try {
          const handled = await onUpdateReady(session.downloaded || { version: '?' });
          if (handled !== false) return; // renderer owns the prompt now
        } catch { /* renderer unreachable — fall through to the native dialog */ }
      }
      const win = getWindow();
      if (!win || !dialog) return;
      const { response } = await dialog.showMessageBox(win, {
        type: 'info',
        title: 'Update ready to install',
        message: `Cinelab ${session.downloaded ? session.downloaded.version : ''} has been downloaded`,
        detail: 'Restart now to install it, or pick "Later" and it will install when you next quit Cinelab.',
        buttons: ['Restart now', 'Later'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      });
      if (response === 0) autoUpdater.quitAndInstall();
    } catch { /* never let the prompt disturb anything */ } finally {
      promptOpen = false;
    }
  }

  autoUpdater.on('update-cancelled', (info) => {
    // Download cancelled by skipVersion() — settle the session quietly.
    log.log && log.log('[autoupdate] update cancelled:', (info && info.version) || '?');
    session.available = null;
    session.cancellationToken = null;
    session.lastError = null;
    if (session.manualRecheckVersion === ((info && info.version) || null)) session.manualRecheckVersion = null;
  });
  autoUpdater.on('update-available', (info) => {
    // Note: a manual re-check of a previously skipped version reaches this handler —
    // the user explicitly asked, so announcing is correct here. Automatic checks never
    // get this far for skipped versions (skip is filtered at discovery time).
    const version = (info && info.version) || '?';
    session.available = { version };
    session.lastError = null;
    log.log && log.log('[autoupdate] update available:', version);
    try { if (typeof onUpdateAvailable === 'function') onUpdateAvailable(version); } catch { /* notify-only */ }
  });
  autoUpdater.on('download-progress', (info) => {
    if (typeof onUpdateProgress !== 'function') return;
    const percent = Number(info && info.percent);
    const transferred = Number(info && info.transferred);
    const total = Number(info && info.total);
    try {
      onUpdateProgress({
        percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : null,
        transferred: Number.isFinite(transferred) ? transferred : null,
        total: Number.isFinite(total) ? total : null,
        bytesPerSecond: Number.isFinite(Number(info && info.bytesPerSecond)) ? Number(info.bytesPerSecond) : null,
      });
    } catch { /* progress must never break the updater */ }
  });
  autoUpdater.on('update-downloaded', (info) => {
    const version = (info && info.version) || (session.available && session.available.version) || '?';
    // A manual re-check of a previously skipped version is authorized for exactly this
    // attempt: the download becomes ready like any other. The authorization is consumed
    // here, and a NEW skip recorded during the attempt revokes it in skipVersion().
    const authorized = session.manualRecheckVersion === version;
    if (authorized) session.manualRecheckVersion = null;
    const skippedMark = readSkipped();
    const skipped = (skippedMark && version === skippedMark) || session.skippedVersions.has(version);
    if (skipped && !authorized) {
      // The user skipped exactly this version — never prompt, never install on quit.
      log.log && log.log('[autoupdate] downloaded skipped version', version, '- ignoring');
      session.available = null;
      session.downloaded = null;
      autoUpdater.autoInstallOnAppQuit = false;
      return;
    }
    session.downloaded = { version };
    // A newer, unskipped build is on disk — re-arm install-on-quit even if an
    // earlier skip disarmed it (skipping X must never mute 1.2.0 downloaded later).
    autoUpdater.autoInstallOnAppQuit = true;
    log.log && log.log('[autoupdate] update downloaded:', session.downloaded.version);
    promptRestart();
  });
  autoUpdater.on('error', (err) => {
    session.lastError = String((err && err.message) || err);
    // The download (if any) is dead — the "downloading" state must not survive the error.
    session.available = null;
    session.cancellationToken = null;
    session.manualRecheckVersion = null;
    log.warn && log.warn('[autoupdate] error:', session.lastError);
    try { if (typeof onUpdateError === 'function') onUpdateError(session.lastError); } catch { /* notify-only */ }
  });

  /** Run a check; resolves to the current status snapshot. Never throws. */
  async function check({ auto = false } = {}) {
    if (session.downloaded) {
      return { status: 'update-ready', version: session.downloaded.version, current: currentVersion, via: 'auto' };
    }
    // 1) Discovery — desktop-v* tags only; reuses updateCheck.js semantics
    //    (1h throttle, ETag cache, skip-version). Android releases invisible.
    let found;
    try {
      found = await discover(auto);
    } catch (err) {
      found = { status: 'error', message: String((err && err.message) || err) };
    }
    if (!found || (found.status !== 'update-available' && found.status !== 'throttled')) {
      // current | skipped | unknown | error — the renderer knows how to present
      // all of these; auto callers stay silent either way.
      return { ...(found || { status: 'error', message: 'update discovery failed' }), via: 'auto' };
    }
    if (found.status === 'throttled') {
      // The hourly API throttle must not mute a prompt for a release we already
      // KNOW is newer — the cached baseline costs zero extra API calls to act on.
      const last = found.lastResult && typeof found.lastResult.version === 'string' ? found.lastResult : null;
      const newer = last && compareVersions(last.version, currentVersion) > 0;
      const skippedMark = readSkipped();
      const skipped = skippedMark && last && skippedMark === last.version;
      if (!newer || skipped) {
        return { ...found, via: 'auto' };
      }
      found = { status: 'update-available', version: last.version, url: last.url, current: currentVersion, latest: last.version, skipped: false };
    }
    // Remember whether THIS version was already skipped when this check began. A skip
    // recorded DURING the check binds even a manual check (the user just said no); a
    // pre-existing skip only binds automatic checks — a manual check of a skipped
    // version is the user explicitly asking, and it must be allowed to download.
    const preSkipped = isSkippedMarked(String(found.version));
    const skipGenerationAtStart = session.skipGeneration;
    // 2) Self-update from the exact tag's asset directory.
    const tag = `${TAG_PREFIX}${found.version}`;
    const tagUrl = `${RELEASES_URL}/tag/${tag}`;
    let updaterResult = null;
    try {
      autoUpdater.setFeedURL({ provider: 'generic', url: `${RELEASES_URL}/download/${tag}/` });
      updaterResult = await Promise.race([
        autoUpdater.checkForUpdates(),
        new Promise((_, reject) => {
          const t = setTimeout(() => reject(new Error(`update check timed out after ${CHECK_TIMEOUT_MS / 1000}s`)), CHECK_TIMEOUT_MS);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]);
    } catch (err) {
      // Auto callers must stay silent — main.js ignores the status; manual
      // callers surface the message with a release-page fallback.
      const message = String((err && err.message) || err);
      return { status: 'error', message, via: 'auto', url: tagUrl };
    }
    // Never leave the download promise unobserved: after a skip it rejects with
    // a CancellationError, and download failures reject too — the 'error' event
    // is the surfacing path, the promise is not.
    const downloadPromise = updaterResult && updaterResult.downloadPromise;
    if (downloadPromise && typeof downloadPromise.then === 'function') {
      downloadPromise.catch(() => { /* surfaced via the 'error'/'update-cancelled' events */ });
    }
    session.cancellationToken = updaterResult && updaterResult.cancellationToken ? updaterResult.cancellationToken : null;
    if (session.downloaded) {
      return { status: 'update-ready', version: session.downloaded.version, current: currentVersion, via: 'auto', url: tagUrl };
    }
    // A NEW skip recorded during this attempt (generation moved) binds even a manual
    // check — preSkipped cannot tell an old skip from a new one, the generation can.
    // A pre-existing skip on an automatic check still cancels (belt and braces).
    const skippedDuringCheck = session.skipGeneration !== skipGenerationAtStart && isSkippedMarked(String(found.version));
    if (skippedDuringCheck || (preSkipped && auto)) {
      const token = session.cancellationToken;
      try { if (token && typeof token.cancel === 'function') token.cancel(); } catch (err) { log.warn && log.warn('[autoupdate] cancel failed:', (err && err.message) || err); }
      session.cancellationToken = null;
      session.available = null;
      session.lastError = null;
      return { status: 'skipped', version: found.version, current: currentVersion, via: 'auto', url: tagUrl };
    }
    // electron-updater can look at the tag's update metadata and decide there is
    // NO update after all (isUpdateAvailable === false). Reporting
    // update-available anyway left Settings stuck on "downloading…" forever.
    if (updaterResult && updaterResult.isUpdateAvailable === false) {
      session.available = null;
      return {
        status: 'not-available',
        message: 'The update feed reports no update available for this build (its update metadata disagrees with the release). You can download the installer manually.',
        version: found.version,
        current: currentVersion,
        via: 'auto',
        url: tagUrl,
      };
    }
    if (preSkipped && !auto) {
      // Manual re-check of a pre-skipped build: authorize THIS attempt to download it
      // through update-downloaded. Consumed there; a new skip recorded during the
      // attempt revokes the authorization in skipVersion().
      session.manualRecheckVersion = found.version;
    }
    session.available = { version: found.version };
    return { status: 'update-available', version: found.version, current: currentVersion, via: 'auto', url: tagUrl };
  }

  /** Manual check from Settings — same call, non-silent semantics handled by the renderer. */
  async function checkManual() {
    return check({ auto: false });
  }

  /**
   * Skip exactly this version: record it, CANCEL any download in flight for it,
   * and — if it already sits downloaded — stop the install-on-quit path so the
   * skipped update is never applied behind the user's back.
   */
  async function skipVersion(version) {
    const bare = String(version || '').replace(/^desktop-v/i, '');
    session.skippedVersions.add(bare);
    session.skipGeneration += 1; // every skip counts — even re-skipping a known version
    if (session.manualRecheckVersion === bare) session.manualRecheckVersion = null; // a new skip revokes the manual authorization
    try { updateCheck.setSkipped(userDataDir, bare); } catch { /* best effort */ }
    if (session.available && session.available.version === bare) {
      // electron-updater has no cancelDownload() — cancel through the token the
      // in-flight check handed us (CancellationToken.cancel()).
      const token = session.cancellationToken;
      try { if (token && typeof token.cancel === 'function') token.cancel(); } catch (err) { log.warn && log.warn('[autoupdate] cancel failed:', (err && err.message) || err); }
      session.available = null;
      session.cancellationToken = null;
    }
    if (session.downloaded && session.downloaded.version === bare) {
      session.downloaded = null;
      autoUpdater.autoInstallOnAppQuit = false;
    }
    session.lastError = null;
    return true;
  }

  /** Single click to install a downloaded update. Returns false when nothing is ready. */
  function install() {
    if (!session.downloaded) return false;
    autoUpdater.quitAndInstall();
    return true;
  }

  /** Launch-time check (respects the caller's settings gate) + hourly interval. */
  function start({ autoCheck = true } = {}) {
    if (autoCheck) check({ auto: true }).catch(() => {});
    if (!session.interval) {
      session.interval = setInterval(() => { check({ auto: true }).catch(() => {}); }, CHECK_INTERVAL_MS);
      if (typeof session.interval.unref === 'function') session.interval.unref();
    }
  }

  function stop() {
    if (session.interval) clearInterval(session.interval);
    session.interval = null;
  }

  /** Read-only session snapshot for the renderer pull on init — covers events lost at startup. */
  function getState() {
    return { available: session.available, downloaded: session.downloaded, lastError: session.lastError };
  }

  return { check, checkManual, install, start, stop, getState, skipVersion, autoUpdateSupported, RELEASES_URL };
}

module.exports = { createAutoUpdater, autoUpdateSupported, RELEASES_URL, CHECK_INTERVAL_MS };
