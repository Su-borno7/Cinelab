'use strict';
/**
 * Update-check contract tests (desktop). All network access is injected.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  checkForUpdates,
  setSkipped,
  latestDesktopRelease,
  platformExt,
  readCache,
  THROTTLE_MS,
} = require('../src/main/updateCheck');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-update-check-'));
}

const release = (tag, { prerelease = false, draft = false, assets = ['cinelab.AppImage'] } = {}) => ({
  tag_name: tag,
  prerelease,
  draft,
  html_url: `https://example.com/releases/${tag}`,
  assets: assets.map((name) => ({ name })),
});

function okJson(body, etag) {
  return {
    ok: true,
    status: 200,
    headers: { get: (k) => (String(k).toLowerCase() === 'etag' ? (etag || null) : null) },
    json: async () => body,
  };
}

const HOUR = 60 * 60 * 1000;

test('platformExt maps macOS to .dmg (not AppImage)', () => {
  assert.equal(platformExt('darwin'), '.dmg');
  assert.equal(platformExt('win32'), '.exe');
  assert.equal(platformExt('linux'), '.AppImage');
});

test('latestDesktopRelease filters drafts, prereleases, non-desktop tags, and picks the newest with a matching asset', () => {
  const releases = [
    release('desktop-v1.0.13', { prerelease: true }),     // prerelease → ignored
    release('desktop-v1.0.12', { draft: true }),          // draft → ignored
    release('android-v1.0.31'),                           // wrong track → ignored
    release('desktop-v1.0.11', { assets: ['x.exe'] }),    // windows-only asset
    release('desktop-v1.0.10', { assets: ['x.AppImage'] }),
    release('desktop-v1.0.9', { assets: ['x.AppImage'] }),
  ];
  const latest = latestDesktopRelease(releases, 'linux');
  assert.equal(latest.version, '1.0.10');
  const mac = latestDesktopRelease([release('desktop-v1.0.11', { assets: ['x.AppImage'] })], 'darwin');
  assert.equal(mac, null, 'no .dmg asset → not usable on macOS');
});

test('happy path: newer desktop release with platform asset → update-available, cache persisted, throttle advances', async () => {
  const dir = tmpDir();
  let calls = 0;
  const fetchImpl = async () => { calls += 1; return okJson([release('desktop-v9.9.9')], '"etag-1"'); };
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 1_000 });
  assert.equal(res.status, 'update-available');
  assert.equal(res.version, '9.9.9');
  assert.equal(res.url, 'https://example.com/releases/desktop-v9.9.9');
  const cache = readCache(path.join(dir, 'update-check.json'));
  assert.equal(cache.etag, '"etag-1"');
  assert.equal(cache.lastCheckAt, 1_000);
  assert.equal(cache.lastResult.version, '9.9.9');
  assert.equal(calls, 1);
});

test('current when latest desktop release is not newer', async () => {
  const dir = tmpDir();
  const fetchImpl = async () => okJson([release('desktop-v1.0.9')]);
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 5_000 });
  assert.equal(res.status, 'current');
  assert.equal(res.latest, '1.0.9');
});

test('throttle: a completed check blocks network for 1h; throttle does not advance on its own', async () => {
  const dir = tmpDir();
  let calls = 0;
  const t0 = 1_000_000;
  const fetchImpl = async () => { calls += 1; return okJson([release('desktop-v1.0.9')]); };
  await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, auto: true, now: () => t0 });
  const throttled = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, auto: true, now: () => t0 + THROTTLE_MS - 1000 });
  assert.equal(throttled.status, 'throttled');
  assert.equal(throttled.retryAt, t0 + THROTTLE_MS);
  assert.equal(calls, 1, 'no network call while throttled');
  const cache = readCache(path.join(dir, 'update-check.json'));
  assert.equal(cache.lastCheckAt, t0, 'throttle does not advance itself');
  const fresh = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, auto: true, now: () => t0 + THROTTLE_MS + 1000 });
  assert.equal(calls, 2, 'network allowed again after the throttle window');
  assert.equal(fresh.status, 'current');
});

test('network failure: error returned, throttle NOT advanced', async () => {
  const dir = tmpDir();
  let calls = 0;
  const fetchImpl = async () => { calls += 1; throw new Error('ECONNRESET'); };
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 42_000 });
  assert.equal(res.status, 'error');
  assert.match(res.message, /ECONNRESET/);
  const cache = readCache(path.join(dir, 'update-check.json'));
  assert.equal(cache.lastCheckAt, undefined, 'network failure leaves lastCheckAt untouched');
  // …so the next attempt is not throttled
  const retry = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 43_000 });
  assert.equal(calls, 2);
  assert.equal(retry.status, 'error');
});

test('GitHub answered with HTTP 500: error returned, throttle does NOT advance (transient failures must not mute checks)', async () => {
  const dir = tmpDir();
  const fetchImpl = async () => ({ ok: false, status: 500, headers: { get: () => null } });
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 77_000 });
  assert.equal(res.status, 'error');
  assert.match(res.message, /500/);
  assert.equal(readCache(path.join(dir, 'update-check.json')).lastCheckAt, undefined);
});

test('non-array response (rate limit object): error mentions rate limit, throttle does NOT advance', async () => {
  const dir = tmpDir();
  const fetchImpl = async () => okJson({ message: 'API rate limit exceeded', documentation_url: 'https://docs.github.com/...' });
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 88_000, auto: true });
  assert.equal(res.status, 'error');
  assert.match(res.message, /rate-limited/i);
  assert.equal(readCache(path.join(dir, 'update-check.json')).lastCheckAt, undefined);
});

test('304 flow: baseline stored on first check, reused on 304 (no re-download), throttle advances', async () => {
  const dir = tmpDir();
  let mode = 'first';
  const fetchImpl = async (_url, { headers } = {}) => {
    if (mode === 'first') return okJson([release('desktop-v2.0.0')], '"tag1"');
    assert.equal(headers['If-None-Match'], '"tag1"', 'conditional request carries the cached ETag');
    return { ok: false, status: 304, headers: { get: () => null } };
  };
  const first = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 10_000 });
  assert.equal(first.status, 'update-available');
  mode = 'second';
  const second = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 10_000 + THROTTLE_MS + 1 });
  assert.equal(second.status, 'update-available');
  assert.equal(second.version, '2.0.0');
  assert.equal(readCache(path.join(dir, 'update-check.json')).lastCheckAt, 10_000 + THROTTLE_MS + 1);
});

test('304 without a valid baseline: unknown outcome AND throttle does not advance', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'update-check.json');
  fs.writeFileSync(file, JSON.stringify({ etag: '"x"' }));
  const res = await checkForUpdates({
    userDataDir: dir, currentVersion: '1.0.9', platform: 'linux',
    fetchImpl: async () => ({ ok: false, status: 304, headers: { get: () => null } }),
    now: () => 999_000,
  });
  assert.equal(res.status, 'unknown');
  assert.equal(readCache(file).lastCheckAt, undefined, '304 without baseline must not advance the throttle');
});

test('skipped version silences auto checks but not manual ones', async () => {
  const dir = tmpDir();
  const fetchImpl = async () => okJson([release('desktop-v2.0.0')]);
  setSkipped(dir, '2.0.0');
  const auto = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 1_000, auto: true });
  assert.equal(auto.status, 'skipped');
  // manual check: throttled now in this same process of time — advance time instead
  const manual = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 1_000 + THROTTLE_MS + 1, auto: false });
  assert.equal(manual.status, 'update-available');
  assert.equal(manual.skipped, true, 'manual check still reports the update and its skipped flag');
});

test('macOS: release with .AppImage only does not qualify; .dmg does', async () => {
  const dir = tmpDir();
  const appImageOnly = async () => okJson([release('desktop-v2.0.0', { assets: ['cinelab.AppImage'] })]);
  const miss = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'darwin', fetchImpl: appImageOnly, now: () => 1_000 });
  assert.equal(miss.status, 'error');
  assert.match(miss.message, /No desktop releases/);
  const withDmg = async () => okJson([release('desktop-v2.0.0', { assets: ['cinelab.dmg'] })]);
  const dir2 = tmpDir();
  const hit = await checkForUpdates({ userDataDir: dir2, currentVersion: '1.0.9', platform: 'darwin', fetchImpl: withDmg, now: () => 1_000 });
  assert.equal(hit.status, 'update-available');
});

test('corrupt cache is moved aside and the check proceeds', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'update-check.json');
  fs.writeFileSync(file, '{ not json');
  const fetchImpl = async () => okJson([release('desktop-v1.0.9')]);
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => 5_000 });
  assert.equal(res.status, 'current');
  const leftovers = fs.readdirSync(dir).filter((f) => f.startsWith('update-check.json.corrupt-'));
  assert.equal(leftovers.length, 1);
});

test('manual check (auto: false) bypasses the throttle and hits the network', async () => {
  const dir = tmpDir();
  let calls = 0;
  const t0 = 1_000_000;
  const fetchImpl = async () => { calls += 1; return okJson([release('desktop-v1.0.9')]); };
  await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, auto: true, now: () => t0 });
  const manual = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.9', platform: 'linux', fetchImpl, now: () => t0 + HOUR });
  assert.equal(calls, 2, 'manual check must not be muted by the throttle');
  assert.equal(manual.status, 'current');
});

/* ─────────────── Regression coverage for the pagination / stale-baseline bugs ─────────────── */

test('page 2 is fetched when page 1 holds no qualifying desktop release (android-v* crowding)', async () => {
  const dir = tmpDir();
  const page1 = Array.from({ length: 30 }, (_, i) => release(`android-v${50 - i}.0.0`));
  const page2 = [release('desktop-v1.5.0', { assets: ['cinelab.AppImage'] })];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (String(url).includes('page=2')) return okJson(page2, '"etag-p2"');
    return okJson(page1, '"etag-p1"');
  };
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, now: () => 1_000 });
  assert.equal(res.status, 'update-available');
  assert.equal(res.version, '1.5.0');
  assert.equal(calls.length, 2, 'page 2 was fetched');
  assert.match(String(calls[1]), /page=2/);
});

test('a full page 1 with a qualifying desktop release does NOT trigger page 2', async () => {
  const dir = tmpDir();
  const page1 = [release('desktop-v9.9.9'), ...Array.from({ length: 29 }, (_, i) => release(`android-v${i}.0.0`))];
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return okJson(page1); };
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, now: () => 1_000 });
  assert.equal(res.status, 'update-available');
  assert.equal(calls.length, 1, 'cheap check — no extra page fetched');
});

test('short page 1 (<30 releases) never fetches page 2', async () => {
  const dir = tmpDir();
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return okJson([release('android-v1.0.0')]); };
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, now: () => 1_000 });
  assert.equal(res.status, 'error');
  assert.match(res.message, /No desktop releases/);
  assert.equal(calls.length, 1);
});

test('page 2 failure degrades to page-1 results instead of failing the whole check', async () => {
  const dir = tmpDir();
  const page1 = Array.from({ length: 30 }, (_, i) => release(`android-v${50 - i}.0.0`));
  const fetchImpl = async (url) => {
    if (String(url).includes('page=2')) throw new Error('socket hang up');
    return okJson(page1, '"etag-p1"');
  };
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, now: () => 1_000 });
  assert.equal(res.status, 'error');
  assert.match(res.message, /No desktop releases/);
});

test('empty valid listing CLEARS the cached baseline — a later 304 no longer re-reports the stale release', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'update-check.json');
  // A stale cache from before the desktop releases vanished from the listing
  fs.writeFileSync(file, JSON.stringify({ etag: '"stale-etag"', lastResult: { version: '9.9.9', url: 'https://example.com/releases/desktop-v9.9.9' } }));
  // GitHub answers 200 with an empty listing and a NEW etag
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl: async () => okJson([], '"fresh-etag"'), now: () => 1_000 });
  assert.equal(res.status, 'error');
  assert.match(res.message, /No desktop releases/);
  const cache = readCache(file);
  assert.equal(cache.lastResult, null, 'stale baseline cleared');
  assert.equal(cache.etag, null, 'stale etag cleared — a later check cannot revalidate it');
  // The next 304 (or a cache carrying no baseline) must NOT surface the stale release
  const second = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl: async () => ({ ok: false, status: 304, headers: { get: () => null } }), now: () => 1_000 + THROTTLE_MS + 1 });
  assert.equal(second.status, 'unknown');
  assert.notEqual(second.version, '9.9.9');
});

/* ─────────── Regression coverage: later-page baseline vs page-1 ETag ─────────── */

test('a later-page baseline is never revalidated with page 1’s ETag — a changed page 2 is seen', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'update-check.json');
  const page1 = Array.from({ length: 30 }, (_, i) => release(`android-v${60 - i}.0.0`));
  let page2Version = '2.0.0';
  const seen = [];
  const fetchImpl = async (url, { headers } = {}) => {
    seen.push({ url: String(url), headers: headers || {} });
    if (String(url).includes('page=2')) {
      return okJson([release(`desktop-v${page2Version}`, { assets: ['cinelab.AppImage'] })], '"p2-etag"');
    }
    return okJson(page1, '"p1-etag"'); // page 1 byte-identical (same etag) across both checks
  };
  const first = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, auto: true, now: () => 1_000 });
  assert.equal(first.status, 'update-available');
  assert.equal(first.version, '2.0.0');
  const cache = readCache(file);
  assert.equal(cache.lastResultPage, 2, 'baseline recorded as page-2');
  assert.equal(cache.etag, null, 'page-1 ETag NOT stored for a later-page baseline');
  // Page 1 unchanged (would 304), but page 2 now carries a newer desktop release
  page2Version = '3.0.0';
  seen.length = 0;
  const second = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, auto: true, now: () => 1_000 + THROTTLE_MS + 1 });
  assert.equal(second.status, 'update-available');
  assert.equal(second.version, '3.0.0', 'the changed page 2 is seen — no stale 304-driven result');
  const page1Call = seen.find((c) => !c.url.includes('page=2'));
  assert.ok(page1Call, 'second check fetched page 1');
  assert.equal(page1Call.headers['If-None-Match'], undefined, 'no page-1 ETag revalidation of a later-page baseline');
});

test('a legacy cache without page info cannot revalidate via a stale page-1 ETag', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'update-check.json');
  fs.writeFileSync(file, JSON.stringify({ etag: '"legacy-etag"', lastResult: { version: '1.0.1', url: 'https://example.com/releases/desktop-v1.0.1' } })); // no lastResultPage
  let sawIfNoneMatch = false;
  const fetchImpl = async (url, { headers } = {}) => {
    if (headers && headers['If-None-Match']) sawIfNoneMatch = true;
    return okJson([release('desktop-v1.0.2')], '"fresh-etag"');
  };
  const res = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, auto: false, now: () => 2_000 });
  assert.equal(sawIfNoneMatch, false, 'legacy cache must not send If-None-Match');
  assert.equal(res.status, 'update-available');
  assert.equal(res.version, '1.0.2');
});

test('page-1 baseline still revalidates through 304 (regression guard)', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'update-check.json');
  const fetchImpl = async (url, { headers } = {}) => {
    if (headers && headers['If-None-Match'] === '"p1-etag"') return { ok: false, status: 304, headers: { get: () => null } };
    return okJson([release('desktop-v2.0.0')], '"p1-etag"');
  };
  const first = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, auto: true, now: () => 3_000 });
  assert.equal(first.status, 'update-available');
  assert.equal(readCache(file).lastResultPage, 1, 'page-1 baseline tagged as page 1');
  assert.equal(readCache(file).etag, '"p1-etag"');
  const second = await checkForUpdates({ userDataDir: dir, currentVersion: '1.0.0', platform: 'linux', fetchImpl, auto: true, now: () => 3_000 + THROTTLE_MS + 1 });
  assert.equal(second.status, 'update-available');
  assert.equal(second.version, '2.0.0', '304 reuses the page-1 baseline');
});
