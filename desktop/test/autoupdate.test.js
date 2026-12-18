'use strict';
/**
 * Auto-update unit tests. Neither electron-updater nor the network is loaded
 * here — discovery result and the updater itself are injected fakes. What is
 * under test: platform gating, desktop-v* discovery passthrough (throttle /
 * skipped / error semantics), the per-tag generic feed URL, the background
 * download → single-click restart flow, and silent-auto failure semantics.
 */
const test = require('node:test');
const assert = require('node:assert');
const { createAutoUpdater, autoUpdateSupported, RELEASES_URL } = require('../src/main/autoupdate');

class FakeUpdater {
  constructor() {
    this.handlers = {};
    this.autoDownload = false;
    this.autoInstallOnAppQuit = false;
    this.logger = null;
    this.quitCalls = 0;
    this.setFeedURLCalls = [];
    this.checkForUpdatesCalls = 0;
    this.failWith = null; // Error to throw from checkForUpdates
    this.result = undefined; // override the checkForUpdates() resolution when set
  }
  on(event, cb) {
    (this.handlers[event] = this.handlers[event] || []).push(cb);
    return this;
  }
  emit(event, ...args) {
    for (const cb of this.handlers[event] || []) cb(...args);
  }
  setFeedURL(options) {
    this.setFeedURLCalls.push(options);
  }
  async checkForUpdates() {
    this.checkForUpdatesCalls += 1;
    if (this.failWith) {
      const err = this.failWith;
      this.emit('error', err);
      throw err;
    }
    if (this.result !== undefined) return this.result;
    return { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: Promise.resolve([]) };
  }
  simulateDownloaded(version = '1.1.0') {
    this.emit('update-downloaded', { version });
  }
  quitAndInstall() {
    this.quitCalls += 1;
  }
}

const silentLog = { log() {}, warn() {}, error() {}, debug() {} };
const fakeWindow = {};
const AVAILABLE = { status: 'update-available', version: '1.1.0', current: '1.0.10', url: 'https://github.com/Su-borno7/Cinelab/releases/tag/desktop-v1.1.0' };

function makeUpdater(rest = {}) {
  const { platform = 'win32', env = {}, isPackaged = true, dialogResponse = null, discovery = AVAILABLE, updaterFails = null, userDataDir = '/tmp/cinelab-test-userdata' } = rest;
  const fake = new FakeUpdater();
  fake.failWith = updaterFails;
  if ('updaterResult' in rest) fake.result = rest.updaterResult;
  const dialogCalls = [];
  const dialog = dialogResponse === null
    ? null
    : { async showMessageBox(win, opts) { dialogCalls.push({ win, opts }); return { response: dialogResponse }; } };
  const updater = createAutoUpdater({
    isPackaged,
    currentVersion: '1.0.10',
    platform,
    env,
    userDataDir,
    dialog,
    getWindow: () => fakeWindow,
    openExternal: async () => {},
    log: silentLog,
    autoUpdater: fake,
    discover: async () => discovery,
    ...(rest.onUpdateReady ? { onUpdateReady: rest.onUpdateReady } : {}),
    ...(rest.onUpdateAvailable ? { onUpdateAvailable: rest.onUpdateAvailable } : {}),
    ...(rest.onUpdateProgress ? { onUpdateProgress: rest.onUpdateProgress } : {}),
    ...(rest.onUpdateError ? { onUpdateError: rest.onUpdateError } : {}),
  });
  return { updater, fake, dialogCalls };
}

async function flush(times = 10) {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

test('autoUpdateSupported: windows yes, linux only inside AppImage, mac no', () => {
  assert.equal(autoUpdateSupported('win32', {}), true);
  assert.equal(autoUpdateSupported('linux', { APPIMAGE: '/opt/Cinelab.AppImage' }), true);
  assert.equal(autoUpdateSupported('linux', {}), false);
  assert.equal(autoUpdateSupported('darwin', {}), false);
});

test('returns null when unpackaged or unsupported (caller falls back to release page)', () => {
  assert.equal(createAutoUpdater({ isPackaged: false, autoUpdater: new FakeUpdater(), log: silentLog }), null);
  assert.equal(createAutoUpdater({ isPackaged: true, platform: 'darwin', autoUpdater: new FakeUpdater(), log: silentLog }), null);
  assert.equal(createAutoUpdater({ isPackaged: true, platform: 'linux', env: {}, autoUpdater: new FakeUpdater(), log: silentLog }), null);
});

test('enables background download + install-on-quit', () => {
  const { fake } = makeUpdater();
  assert.equal(fake.autoDownload, true);
  assert.equal(fake.autoInstallOnAppQuit, true);
});

test('no update found → current passthrough, updater never queried', async () => {
  const { updater, fake } = makeUpdater({ discovery: { status: 'current', current: '1.0.10', latest: '1.0.10' } });
  const res = await updater.checkManual();
  assert.equal(res.status, 'current');
  assert.equal(res.via, 'auto');
  assert.equal(fake.checkForUpdatesCalls, 0);
  assert.equal(fake.setFeedURLCalls.length, 0);
});

test('throttled discovery passes through untouched (renderer renders the classic UI)', async () => {
  const discovery = { status: 'throttled', retryAt: 123, lastResult: null };
  const { updater, fake } = makeUpdater({ discovery });
  const res = await updater.checkManual();
  assert.equal(res.status, 'throttled');
  assert.equal(res.retryAt, 123);
  assert.equal(res.via, 'auto');
  assert.equal(fake.checkForUpdatesCalls, 0);
});

test('throttled discovery with a newer cached release still opens the self-update', async () => {
  const discovery = { status: 'throttled', retryAt: 123, lastResult: { version: '1.1.0', url: 'https://github.com/Su-borno7/Cinelab/releases/tag/desktop-v1.1.0' } };
  const { updater, fake } = makeUpdater({ discovery });
  const res = await updater.check({ auto: true });
  assert.equal(res.status, 'update-available');
  assert.equal(res.version, '1.1.0');
  assert.equal(res.via, 'auto');
  assert.equal(fake.setFeedURLCalls.length, 1);
  assert.equal(fake.checkForUpdatesCalls, 1);
});

test('throttled discovery respects a skipped version (no self-update, no prompt)', async () => {
  const fs2 = require('fs');
  const path2 = require('path');
  const dir = '/tmp/cinelab-test-userdata';
  const file = path2.join(dir, 'update-check.json');
  fs2.mkdirSync(dir, { recursive: true });
  let had = false; let prev = null;
  try { prev = fs2.readFileSync(file, 'utf8'); had = true; } catch { /* absent */ }
  fs2.writeFileSync(file, JSON.stringify({ skippedVersion: '1.1.0' }));
  try {
    const discovery = { status: 'throttled', retryAt: 123, lastResult: { version: '1.1.0', url: 'https://example.com/r' } };
    const { updater, fake } = makeUpdater({ discovery });
    const res = await updater.check({ auto: true });
    assert.equal(res.status, 'throttled');
    assert.equal(fake.checkForUpdatesCalls, 0);
  } finally {
    try { if (had) fs2.writeFileSync(file, prev); else fs2.unlinkSync(file); } catch { /* best effort */ }
  }
});

test('skipped version passes through untouched', async () => {
  const discovery = { status: 'skipped', version: '1.1.0', url: 'https://example.com/r' };
  const { updater, fake } = makeUpdater({ discovery });
  const res = await updater.check({ auto: true });
  assert.equal(res.status, 'skipped');
  assert.equal(fake.checkForUpdatesCalls, 0);
});

test('update found → feed pointed at the exact desktop-v tag, background download starts', async () => {
  const { updater, fake } = makeUpdater();
  const res = await updater.checkManual();
  assert.equal(res.status, 'update-available');
  assert.equal(res.version, '1.1.0');
  assert.equal(res.via, 'auto');
  assert.equal(fake.setFeedURLCalls.length, 1);
  assert.equal(fake.setFeedURLCalls[0].provider, 'generic');
  assert.equal(fake.setFeedURLCalls[0].url, `${RELEASES_URL}/download/desktop-v1.1.0/`);
  assert.equal(fake.checkForUpdatesCalls, 1);
});

test('downloaded update → ready status and single-click install', async () => {
  const { updater, fake } = makeUpdater();
  assert.equal(updater.install(), false, 'nothing downloaded yet');
  await updater.checkManual();
  fake.simulateDownloaded('1.1.0');
  await flush();
  const ready = await updater.checkManual();
  assert.equal(ready.status, 'update-ready');
  assert.equal(ready.version, '1.1.0');
  assert.equal(updater.install(), true);
  assert.equal(fake.quitCalls, 1);
});

test('downloaded update prompts Restart now / Later; Restart installs', async () => {
  const { fake, dialogCalls } = makeUpdater({ dialogResponse: 0 });
  fake.simulateDownloaded('1.1.0');
  await flush();
  assert.equal(dialogCalls.length, 1);
  assert.deepEqual(dialogCalls[0].opts.buttons, ['Restart now', 'Later']);
  assert.match(dialogCalls[0].opts.message, /1\.1\.0/);
  assert.equal(fake.quitCalls, 1, 'Restart now quits into the installer');
});

test('"Later" dismisses the prompt without quitting (autoInstallOnAppQuit still applies)', async () => {
  const { fake, dialogCalls } = makeUpdater({ dialogResponse: 1 });
  fake.simulateDownloaded('1.1.0');
  await flush();
  assert.equal(dialogCalls.length, 1);
  assert.equal(fake.quitCalls, 0);
});

test('updater failure (e.g. release without latest.yml) surfaces error + fallback url, never throws', async () => {
  const { updater } = makeUpdater({ updaterFails: new Error('Cannot find latest.yml in the latest release artifacts') });
  const res = await updater.checkManual();
  assert.equal(res.status, 'error');
  assert.match(res.message, /latest\.yml/);
  assert.equal(res.url, `${RELEASES_URL}/tag/desktop-v1.1.0`);
  assert.equal(res.via, 'auto');
});

test('discovery failure surfaces the error, never throws', async () => {
  const { updater } = makeUpdater({ discovery: { status: 'error', message: 'Couldn\'t reach GitHub (boom)' } });
  const res = await updater.check({ auto: true });
  assert.equal(res.status, 'error');
  assert.match(res.message, /boom/);
});

test('onUpdateReady owning the prompt suppresses the native dialog', async () => {
  const ready = [];
  const available = [];
  const { fake, dialogCalls } = makeUpdater({
    dialogResponse: 0,
    onUpdateReady: async (info) => { ready.push(info.version); return true; },
    onUpdateAvailable: (v) => available.push(v),
  });
  const { updater } = { updater: null };
  fake.emit('update-available', { version: '1.1.0' });
  fake.emit('update-downloaded', { version: '1.1.0' });
  await flush();
  assert.deepEqual(available, ['1.1.0']);
  assert.deepEqual(ready, ['1.1.0']);
  assert.equal(dialogCalls.length, 0, 'native dialog not consulted when the renderer owns the prompt');
  assert.equal(fake.quitCalls, 0);
});

test('onUpdateReady returning false falls back to the native dialog', async () => {
  const { fake, dialogCalls } = makeUpdater({
    dialogResponse: 0,
    onUpdateReady: async () => false,
  });
  fake.emit('update-downloaded', { version: '1.1.0' });
  await flush();
  assert.equal(dialogCalls.length, 1, 'native dialog used when the renderer cannot take the prompt');
  assert.equal(fake.quitCalls, 1, 'Restart now still installs');
});

test('auto check failure stays silent (no dialog, no throw)', async () => {
  const { updater, dialogCalls } = makeUpdater({ updaterFails: new Error('boom'), dialogResponse: 0 });
  const res = await updater.check({ auto: true });
  assert.equal(res.status, 'error');
  assert.equal(dialogCalls.length, 0);
});

/* ─────────────── Regression coverage for the 7 deep-review bugs ─────────────── */

const fs = require('fs');
const os = require('os');
const path = require('path');
const mkdtemp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-update-regression-'));

test('bug 3: updater reports no update → not-available (never "downloading"), session cleared', async () => {
  const { updater } = makeUpdater({ updaterResult: { isUpdateAvailable: false, updateInfo: { version: '1.0.10' } } });
  const res = await updater.checkManual();
  assert.equal(res.status, 'not-available');
  assert.equal(res.url, `${RELEASES_URL}/tag/desktop-v1.1.0`, 'offers the manual installer link for the found tag');
  assert.equal(res.via, 'auto');
  assert.equal(updater.getState().available, null, 'no phantom download state left behind');
});

test('bug 3: updater still reports an update → update-available, session marked downloading', async () => {
  const { updater } = makeUpdater({ updaterResult: { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: Promise.resolve([]) } });
  const res = await updater.checkManual();
  assert.equal(res.status, 'update-available');
  assert.equal(updater.getState().available.version, '1.1.0');
});

test('bug 1: skip cancels the in-flight download through the updater’s cancellation token', async () => {
  let cancelled = false;
  const token = { cancel() { cancelled = true; } };
  const pending = new Promise(() => {}); // download never settles within the test
  const { updater } = makeUpdater({ userDataDir: mkdtemp(), updaterResult: { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: pending, cancellationToken: token } });
  const res = await updater.check({ auto: true });
  assert.equal(res.status, 'update-available');
  assert.equal(updater.getState().available.version, '1.1.0');
  await updater.skipVersion('1.1.0');
  assert.equal(cancelled, true, 'the in-flight download is cancelled');
  assert.equal(updater.getState().available, null, 'no phantom download state');
});

test('bug 1: update-downloaded for a skipped version is ignored — no prompt, no quit-install', async () => {
  const dir = mkdtemp();
  const { updater, fake, dialogCalls } = makeUpdater({ userDataDir: dir, dialogResponse: 0 });
  await updater.skipVersion('1.1.0');
  fake.simulateDownloaded('1.1.0');
  await flush();
  assert.equal(dialogCalls.length, 0, 'ready prompt never shown for a skipped version');
  assert.equal(fake.quitCalls, 0, 'quit-and-install never happens for a skipped version');
  assert.equal(fake.autoInstallOnAppQuit, false, 'install-on-quit disarmed');
  assert.equal(updater.getState().downloaded, null);
  assert.equal(updater.install(), false, 'nothing installable left for the skipped version');
});

test('bug 1: skipping one version does not mute the next', async () => {
  const dir = mkdtemp();
  const { updater, fake, dialogCalls } = makeUpdater({ userDataDir: dir, dialogResponse: 0 });
  await updater.skipVersion('1.1.0');
  fake.simulateDownloaded('1.2.0'); // a NEWER release, not the skipped one
  await flush();
  assert.equal(dialogCalls.length, 1, 'ready prompt still fires for an unskipped version');
  assert.equal(fake.autoInstallOnAppQuit, true, 'install-on-quit re-arms for a later unskipped update');
});

test('bug 2: updater error event surfaces to onUpdateError and records lastError', async () => {
  const errors = [];
  const { updater, fake } = makeUpdater({ onUpdateError: (m) => errors.push(m) });
  fake.emit('error', new Error('net::ERR_CONNECTION_RESET while downloading'));
  assert.deepEqual(errors, ['net::ERR_CONNECTION_RESET while downloading']);
  assert.equal(updater.getState().lastError, 'net::ERR_CONNECTION_RESET while downloading');
});

test('bug 2: update-cancelled settles the session without an error banner', async () => {
  const { updater, fake } = makeUpdater();
  fake.emit('update-available', { version: '1.1.0' });
  assert.equal(updater.getState().available.version, '1.1.0');
  fake.emit('update-cancelled', { version: '1.1.0' });
  assert.equal(updater.getState().available, null);
  assert.equal(updater.getState().lastError, null);
});

test('bug 1/2: downloadPromise rejection after a skip stays unobserved — no crash, no unhandled rejection', async () => {
  const dir = mkdtemp();
  const laterReject = new Promise((_, reject) => { setImmediate(() => reject(new Error('cancelled'))); });
  const { updater } = makeUpdater({ userDataDir: dir, updaterResult: { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: laterReject } });
  const res = await updater.check({ auto: true });
  assert.equal(res.status, 'update-available');
  await flush(); // would throw on an unhandled rejection in this process
});

/* ─────────── Regression coverage: skip while the check is still in flight ─────────── */

test('bug 4 (follow-up): skip recorded before the token arrives still cancels and never re-arms state', async () => {
  const dir = mkdtemp();
  const { updater, fake, dialogCalls } = makeUpdater({ userDataDir: dir, dialogResponse: 0 });
  // Gated updater: emits update-available (as the real one does mid-check) then holds the check open
  let releaseCheck;
  const gate = new Promise((resolve) => { releaseCheck = resolve; });
  let cancelled = false;
  const pendingDownload = new Promise(() => {}); // the download never settles within the test
  const token = { cancel() { cancelled = true; } };
  fake.checkForUpdates = async function gatedCheckForUpdates() {
    this.checkForUpdatesCalls += 1;
    this.emit('update-available', { version: '1.1.0' }); // lands BEFORE the check result / token do
    await gate;
    return { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: pendingDownload, cancellationToken: token };
  };
  const run = updater.check({ auto: true });
  // Let discovery finish and the updater emit update-available
  for (let i = 0; i < 20 && !fake.handlers && (updater.getState().available == null); i += 1) await flush();
  await flush();
  assert.equal(updater.getState().available && updater.getState().available.version, '1.1.0', 'available announced while the check is in flight');
  // User skips NOW — before the check result (and its token) arrive
  await updater.skipVersion('1.1.0');
  assert.equal(updater.getState().available, null);
  assert.equal(cancelled, false, 'no token exists yet — nothing to cancel at skip time');
  // The check resolves; the skipped-during-flight guard must cancel the download that just started
  releaseCheck();
  const res = await run;
  assert.equal(res.status, 'skipped');
  await flush();
  assert.equal(cancelled, true, 'the download is cancelled as soon as the token exists');
  assert.equal(updater.getState().available, null, 'downloading state NOT restored after the skip');
  assert.equal(updater.install(), false);
  assert.equal(dialogCalls.length, 0, 'no ready prompt for a skipped update');
  assert.equal(fake.autoInstallOnAppQuit, true, 'untouched — nothing was ever downloaded');
});

test('bug 4 (follow-up): after a skip, the update-available announce still reaches the renderer (manual re-check is not muted)', async () => {
  const dir = mkdtemp();
  const available = [];
  const { updater, fake } = makeUpdater({ userDataDir: dir, onUpdateAvailable: (v) => available.push(v) });
  await updater.skipVersion('1.1.0');
  fake.emit('update-available', { version: '1.1.0' });
  // The manual re-check path reaches the updater on purpose — the announce must flow.
  assert.deepEqual(available, ['1.1.0']);
});

test('bug 2 (follow-up): updater error clears the downloading state so getState reports cleanly', async () => {
  const { updater, fake } = makeUpdater();
  fake.emit('update-available', { version: '1.1.0' });
  assert.equal(updater.getState().available.version, '1.1.0');
  fake.emit('error', new Error('net::ERR_CONNECTION_RESET'));
  assert.equal(updater.getState().available, null, 'error clears the phantom download');
  assert.equal(updater.getState().lastError, 'net::ERR_CONNECTION_RESET');
});

/* ─────── Regression coverage: pre-existing vs in-flight skip ─────── */

test('bug 3 (follow-up): manual check of a previously skipped version downloads it (not muted)', async () => {
  const dir = mkdtemp();
  const available = [];
  const { updater, fake } = makeUpdater({
    userDataDir: dir,
    updaterResult: { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: Promise.resolve([]) },
    onUpdateAvailable: (v) => available.push(v),
  });
  await updater.skipVersion('1.1.0'); // skipped EARLIER (persisted on disk)
  // The fake updater emits the announce mid-check, like electron-updater does
  const origCheck = fake.checkForUpdates.bind(fake);
  fake.checkForUpdates = async () => { fake.emit('update-available', { version: '1.1.0' }); return origCheck(); };
  const res = await updater.checkManual();
  assert.equal(res.status, 'update-available', 'manual check is allowed to proceed with a skipped version');
  assert.equal(fake.setFeedURLCalls.length, 1);
  assert.deepEqual(available, ['1.1.0'], 'the manual re-check is announced');
});

test('bug 3 (follow-up): auto check of a previously skipped version is still cancelled on sight', async () => {
  const dir = mkdtemp();
  let cancelled = false;
  const token = { cancel() { cancelled = true; } };
  const pending = new Promise(() => {});
  const { updater, fake } = makeUpdater({ userDataDir: dir, updaterResult: { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: pending, cancellationToken: token } });
  await updater.skipVersion('1.1.0');
  const res = await updater.check({ auto: true });
  assert.equal(res.status, 'skipped');
  assert.equal(cancelled, true, 'belt-and-braces cancel on an automatic pass');
  assert.equal(updater.getState().available, null);
});

test('bug 3 (follow-up): a skip recorded DURING a manual check still cancels (in-flight skip binds both)', async () => {
  const dir = mkdtemp();
  const { updater, fake } = makeUpdater({ userDataDir: dir, dialogResponse: 0 });
  let releaseCheck;
  const gate = new Promise((resolve) => { releaseCheck = resolve; });
  let cancelled = false;
  const token = { cancel() { cancelled = true; } };
  const pendingDownload = new Promise(() => {});
  fake.checkForUpdates = async function gatedCheckForUpdates() {
    this.checkForUpdatesCalls += 1;
    this.emit('update-available', { version: '1.1.0' });
    await gate;
    return { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: pendingDownload, cancellationToken: token };
  };
  const run = updater.checkManual(); // the user explicitly asked — but then said "skip" mid-download
  await flush();
  await updater.skipVersion('1.1.0'); // lands while the check is in flight
  releaseCheck();
  const res = await run;
  assert.equal(res.status, 'skipped');
  assert.equal(cancelled, true, 'in-flight manual skip still cancels the download');
  assert.equal(updater.getState().available, null);
});

/* ─────── Regression coverage: manual authorization through download completion ─────── */

test('issue 1 (round 3): manual re-check of a skipped version — completion becomes ready and installs', async () => {
  const dir = mkdtemp();
  const ready = [];
  const token = { cancel() {} };
  const { updater, fake } = makeUpdater({
    userDataDir: dir,
    updaterResult: { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: Promise.resolve([]), cancellationToken: token },
    onUpdateReady: async (info) => { ready.push(info.version); return true; },
  });
  await updater.skipVersion('1.1.0'); // skipped earlier
  const res = await updater.checkManual();
  assert.equal(res.status, 'update-available');
  fake.simulateDownloaded('1.1.0'); // download completes
  await flush();
  assert.deepEqual(ready, ['1.1.0'], 'the authorized download reaches the ready prompt');
  assert.equal(updater.getState().downloaded.version, '1.1.0');
  assert.equal(updater.install(), true, 'install works for the manually re-downloaded skipped build');
  assert.equal(fake.quitCalls, 1);
});

test('issue 1 (round 3): a NEW skip during the manual attempt revokes the authorization', async () => {
  const dir = mkdtemp();
  const ready = [];
  let cancelled = false;
  const token = { cancel() { cancelled = true; } };
  const pendingDownload = new Promise(() => {}); // download still in flight
  const { updater, fake } = makeUpdater({
    userDataDir: dir,
    updaterResult: { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: pendingDownload, cancellationToken: token },
    onUpdateReady: async (info) => { ready.push(info.version); return true; },
  });
  await updater.skipVersion('1.1.0'); // skipped earlier
  const res = await updater.checkManual();
  assert.equal(res.status, 'update-available');
  await updater.skipVersion('1.1.0'); // user skips it AGAIN mid-download — revokes the authorization
  fake.simulateDownloaded('1.1.0'); // even if the download nevertheless completes, the skip wins
  assert.deepEqual(ready, [], 'no ready prompt after a new skip');
  assert.equal(updater.getState().downloaded, null);
  assert.equal(updater.install(), false);
  assert.equal(cancelled, true, 'the in-flight download was cancelled at the second skip');
});

test('issue 2 (round 3): a second skip before the token arrives still cancels the download', async () => {
  const dir = mkdtemp();
  const { updater, fake } = makeUpdater({ userDataDir: dir, dialogResponse: 0 });
  await updater.skipVersion('1.1.0'); // skipped EARLIER (preSkipped would be true)
  let releaseCheck;
  const gate = new Promise((resolve) => { releaseCheck = resolve; });
  let cancelled = false;
  const token = { cancel() { cancelled = true; } };
  const pendingDownload = new Promise(() => {});
  fake.checkForUpdates = async function gatedCheckForUpdates() {
    this.checkForUpdatesCalls += 1;
    this.emit('update-available', { version: '1.1.0' });
    await gate;
    return { isUpdateAvailable: true, updateInfo: { version: '1.1.0' }, downloadPromise: pendingDownload, cancellationToken: token };
  };
  const run = updater.checkManual(); // re-check — allowed to proceed
  await flush();
  await updater.skipVersion('1.1.0'); // the user skips it AGAIN before the token arrives — generation moves
  releaseCheck();
  const res = await run;
  assert.equal(res.status, 'skipped', 'a new skip during the attempt binds even a manual check');
  assert.equal(cancelled, true, 'the download is cancelled as soon as the token exists');
  assert.equal(updater.getState().available, null);
});
