'use strict';
/**
 * Cinelab desktop — Playwright _electron smoke test.
 *
 * Launches the REAL Electron app (isolated temp profile) and verifies:
 *   1. boots home, zero uncaught renderer errors (`pageerror`),
 *      `window.cinelab` preload bridge present;
 *   2. navigation: Home → Search → Settings, screenshots saved to
 *      desktop/e2e-artifacts/ (home.png, search.png, settings.png);
 *   3. the "Play intro before content" toggle under Playback defaults ON,
 *      toggles OFF cleanly, and persists across a reload AND a relaunch
 *      (verified via the UI on both occasions and via store/settings.json on disk);
 *   4. the toggle is flipped back ON before exit (leaves no residue beyond the temp profile).
 *
 * Offline-safe: no provider scraping, no bridge JVM required (the app renders
 * its offline state), no network calls beyond what the app makes on its own.
 * Exits 0 on success, 1 on any failed step, 2 on watchdog timeout.
 *
 * Run: npm run test:e2e   (in CI: xvfb-run -a npm run test:e2e)
 */
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron } = require('playwright-core');

const desktopRoot = path.join(__dirname, '..');
const artifactsDir = path.join(desktopRoot, 'e2e-artifacts');
fs.mkdirSync(artifactsDir, { recursive: true });

// Print the resolved Electron binary up front — the first thing to check when
// the launch fails in CI. (require('electron') prints the dist path.)
try { console.log('[e2e] electron binary:', require('electron')); }
catch (e) { console.error('[e2e] electron binary missing:', e && e.message ? e.message : e); }

const WATCHDOG_MS = 150000;
const userDataCheck = (userData) => path.join(userData, 'store', 'settings.json');
const statusFile = path.join(artifactsDir, 'e2e-status.txt');
function stepLog(line) {
  try { fs.appendFileSync(statusFile, String(line) + '\n'); } catch { /* best effort */ }
}
process.on('uncaughtException', (err) => { stepLog(`uncaughtException: ${err && err.stack || err}`); console.error('[e2e] uncaughtException:', err && err.stack || err); process.exit(1); });
process.on('unhandledRejection', (err) => { stepLog(`unhandledRejection: ${err && err.stack || err}`); console.error('[e2e] unhandledRejection:', err && err.stack || err); process.exit(1); });

const results = [];
const pageErrors = [];

function ok(name, extra = '') {
  results.push({ name, ok: true });
  stepLog(`ok: ${name}`);
  console.log(`  ✓ ${name}${extra ? ` — ${extra}` : ''}`);
}
function fail(name, err) {
  results.push({ name, ok: false, err });
  stepLog(`FAIL: ${name}: ${err && err.stack || err}`);
  console.error(`  ✗ ${name}\n    ${err && err.message ? err.message : err}`);
}

function trackPage(page, label) {
  page.on('pageerror', (err) => pageErrors.push(`[${label}] pageerror: ${err && err.message ? err.message : err}`));
  page.on('crash', () => pageErrors.push(`[${label}] renderer process crashed`));
}

async function launchApp(tmpRoot, label) {
  const userDataDir = path.join(tmpRoot, 'user-data');
  fs.mkdirSync(userDataDir, { recursive: true });
  const app = await _electron.launch({
    args: [desktopRoot, `--user-data-dir=${userDataDir}`, '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
    cwd: desktopRoot,
    env: {
      ...process.env,
      HOME: tmpRoot,
      XDG_CONFIG_HOME: path.join(tmpRoot, '.config'),
      CINELAB_E2E: '1', // suppresses the first-open native credit + auto-update prompt (unblockable from CDP)
    },
    timeout: 60000,
  });
  const window = await app.firstWindow({ timeout: 60000 });
  trackPage(window, label);
  await window.waitForFunction(() => typeof window.cinelab === 'object' && window.cinelab !== null, null, { timeout: 30000 });
  await window.waitForFunction(() => {
    const home = document.getElementById('screen-home');
    return home && !home.hidden;
  }, null, { timeout: 30000 });
  return { app, window, userDataDir };
}

async function userDataOf(window) {
  const info = await window.evaluate(() => (typeof window.cinelab !== 'undefined' ? window.cinelab.appInfo() : null));
  assert.ok(info && info.userData, 'appInfo exposed a userData path');
  return info.userData;
}

async function waitScreen(window, id) {
  await window.waitForFunction((sid) => {
    const el = document.getElementById(sid);
    return el && !el.hidden;
  }, id, { timeout: 15000 });
}

async function shoot(window, name, electronApp) {
  const file = path.join(artifactsDir, name);
  try {
    await window.screenshot({ path: file });
  } catch (err) {
    // Headless fallback: capture straight from the main process' webContents —
    // CDP Page.captureScreenshot can't always grab a frame without a GPU/WM.
    const b64 = await electronApp.evaluate(async ({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (!win) throw new Error('no BrowserWindow to capture');
      const img = await win.webContents.capturePage();
      return img.toPNG().toString('base64');
    });
    fs.writeFileSync(file, Buffer.from(b64, 'base64'));
    console.log(`  📸 ${name} (via webContents.capturePage fallback: ${err && err.message ? err.message : err})`);
  }
  const kb = (fs.statSync(file).size / 1024).toFixed(1);
  console.log(`  📸 ${name} (${kb} KB)`);
  return file;
}

async function introToggle(window) {
  const row = window.locator('.setting-row', { hasText: 'Play intro before content' });
  await row.waitFor({ state: 'visible', timeout: 15000 });
  await row.scrollIntoViewIfNeeded();
  return row.locator('input[type="checkbox"]');
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-e2e-'));
  let first = null;
  let second = null;
  try {
    step('launch 1 (fresh temp profile)');
    first = await launchApp(tmpRoot, 'launch-1');
    const { app, window } = first;

    assert.equal(await window.evaluate(() => typeof window.cinelab === 'object' && window.cinelab !== null), true, 'window.cinelab bridge present');
    ok('preload bridge window.cinelab present');

    await window.bringToFront();
    await shoot(window, 'home.png', app);
    ok('home.png captured');

    await window.click('[data-nav="search"]');
    await waitScreen(window, 'screen-search');
    await shoot(window, 'search.png', app);
    ok('navigation Home → Search works');

    await window.click('[data-nav="settings"]');
    await waitScreen(window, 'screen-settings');
    const checkbox = await introToggle(window);
    assert.equal(await checkbox.isChecked(), true, 'toggle defaults ON on a fresh profile');
    await shoot(window, 'settings.png', app);
    ok('navigation Search → Settings works; toggle defaults ON');

    await checkbox.click();
    await window.waitForFunction(() => {
      const input = [...document.querySelectorAll('.setting-row')]
        .find((r) => r.textContent.includes('Play intro before content'))?.querySelector('input[type="checkbox"]');
      return input && !input.checked;
    }, null, { timeout: 10000 });
    ok('toggle flips OFF cleanly');

    // The IPC round-trip writes store/settings.json — poll briefly instead of assuming.
    const userData = await userDataOf(window);
    const settingsFile = userDataCheck(userData);
    let storedOff = false;
    for (let i = 0; i < 50; i += 1) {
      try {
        const data = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
        if (Object.prototype.hasOwnProperty.call(data, 'playPreRollIntro') && data.playPreRollIntro === false) { storedOff = true; break; }
      } catch { /* file not written yet */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(storedOff, `playPreRollIntro:false persisted to ${settingsFile}`);
    ok('toggle OFF persisted to store/settings.json');

    // location.hash survives reload — land back on #/home first so the
    // post-reload boot lands on the Home screen like a fresh start.
    await window.evaluate(() => { window.location.hash = '#/home'; });
    await window.reload();
    await window.waitForFunction(() => typeof window.cinelab === 'object' && window.cinelab !== null, null, { timeout: 30000 });
    await window.waitForFunction(() => { const h = document.getElementById('screen-home'); return h && !h.hidden; }, null, { timeout: 30000 });
    await window.click('[data-nav="settings"]');
    await waitScreen(window, 'screen-settings');
    assert.equal(await (await introToggle(window)).isChecked(), false, 'toggle OFF survives reload');
    ok('toggle OFF persists across reload');

    await app.close();
    first = null;

    step('launch 2 (same temp profile, fresh process)');
    second = await launchApp(tmpRoot, 'launch-2');
    await second.window.click('[data-nav="settings"]');
    await waitScreen(second.window, 'screen-settings');
    const checkbox2 = await introToggle(second.window);
    assert.equal(await checkbox2.isChecked(), false, 'toggle OFF survives a full relaunch');
    ok('toggle OFF persists across relaunch');

    // leave the profile in the default state
    await checkbox2.click();
    await second.window.waitForFunction(() => { const i = [...document.querySelectorAll('.setting-row')].find((r) => r.textContent.includes('Play intro before content'))?.querySelector('input[type="checkbox"]'); return i && i.checked; }, null, { timeout: 10000 });
    ok('toggle restored to ON');

    await second.app.close();
    second = null;

    if (pageErrors.length) {
      fail('zero uncaught renderer errors', new Error(pageErrors.join('\n')));
    } else {
      ok('zero uncaught renderer errors (pageerror) across both launches');
    }
  } catch (err) {
    fail('e2e flow', err);
    if (err && err.stack) console.error(err.stack);
  } finally {
    for (const ctx of [first, second]) {
      if (ctx) { try { await ctx.app.close(); } catch { /* already gone */ } }
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} e2e checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error('[e2e] unexpected failure:', err);
  process.exit(1);
});

function step(msg) { console.log(`▸ ${msg}`); }

setTimeout(() => {
  console.error('[e2e] watchdog timeout — aborting');
  process.exit(2);
}, WATCHDOG_MS).unref();
