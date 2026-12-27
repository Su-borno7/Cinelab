'use strict';
/**
 * Source health: pure ranking port (Android SourceHealth.ranked / SourceFallback's
 * sibling) and the on-disk store (source_health_v1 / source_last_working_v1
 * analogues).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const H = require('../src/renderer/lib/sourceHealth');
const { SourceHealthStore } = require('../src/main/sourceHealthStore');
const { cacheKeyOf } = require('../src/renderer/lib/unify');

const src = (apiName, url) => ({ apiName, url: url || `https://example/${apiName}`, name: 'Title', year: 2020, quality: null });

// ---------- pure ranking ----------

test('Laplace-smoothed success rate matches Android (successes + 1) / (total + 2)', () => {
  assert.equal(H.successRate(null), 0.5);
  assert.equal(H.successRate({ successes: 0, failures: 0, totalLoadMs: 0 }), 0.5);
  assert.equal(H.successRate({ successes: 3, failures: 1, totalLoadMs: 4000 }), 4 / 6);
  assert.equal(H.successRate({ successes: 0, failures: 10, totalLoadMs: 0 }), 1 / 12);
});

test('average load falls back to 4000ms when there are no successes', () => {
  assert.equal(H.averageLoadMs(null), 4000);
  assert.equal(H.averageLoadMs({ successes: 0, failures: 5, totalLoadMs: 0 }), 4000);
  assert.equal(H.averageLoadMs({ successes: 2, failures: 0, totalLoadMs: 6000 }), 3000);
});

test('health level thresholds: grey < proven green/amber/red', () => {
  assert.equal(H.healthLevel(null), 0);
  assert.equal(H.healthLevel({ successes: 0, failures: 0, totalLoadMs: 0 }), 0);
  assert.equal(H.healthLevel({ successes: 8, failures: 0, totalLoadMs: 100 }), 1); // ~0.9
  assert.equal(H.healthLevel({ successes: 1, failures: 1, totalLoadMs: 100 }), 2); // 0.5
  assert.equal(H.healthLevel({ successes: 0, failures: 8, totalLoadMs: 100 }), 3); // 0.1
});

test('unknown provider ranks below proven-good and above mostly-failing', () => {
  const good = { successes: 9, failures: 1, totalLoadMs: 1000 };      // rate ~0.83
  const bad = { successes: 0, failures: 9, totalLoadMs: 0 };          // rate ~0.09
  const unknown = null;
  const health = { RepoGood: good, RepoBad: bad };
  const ranked = H.rankSources([src('RepoBad'), src('RepoUnknown'), src('RepoGood')], 'c:key', health, {});
  assert.deepEqual(ranked.map((s) => s.apiName), ['RepoGood', 'RepoUnknown', 'RepoBad']);
});

test('last-working source for the title wins outright', () => {
  const health = { RepoA: { successes: 10, failures: 0, totalLoadMs: 100 } };
  const cache = { 'c:inception': 'RepoB' };
  const ranked = H.rankSources([src('RepoA'), src('RepoB'), src('RepoC')], 'c:inception', health, cache);
  assert.equal(ranked[0].apiName, 'RepoB');
});

test('equal health: lower average load time wins', () => {
  const health = {
    RepoSlow: { successes: 5, failures: 0, totalLoadMs: 5 * 60000 },  // 60s avg
    RepoFast: { successes: 5, failures: 0, totalLoadMs: 5 * 500 },    // 0.5s avg
  };
  const ranked = H.rankSources([src('RepoSlow'), src('RepoFast')], 'c:key', health, {});
  assert.equal(ranked[0].apiName, 'RepoFast');
});

test('ranking is stable for exact ties', () => {
  const ranked = H.rankSources([src('RepoA'), src('RepoB'), src('RepoC')], 'c:key', {}, {});
  assert.deepEqual(ranked.map((s) => s.apiName), ['RepoA', 'RepoB', 'RepoC']);
});

test('latency penalty is capped at 0.4', () => {
  const health = { RepoGlacial: { successes: 3, failures: 0, totalLoadMs: 3 * 120000 } };
  // 120s avg → penalty min(0.4, 4.0) = 0.4; rate 0.8 → key 0.4
  const ranked = H.rankSources([src('RepoGlacial'), src('RepoNew')], 'c:key', health, {});
  assert.equal(ranked[0].apiName, 'RepoGlacial'); // 0.4 vs unknown 0.5 - 0.133 = 0.367
});

test('statusOf reports Android-style stats text', () => {
  assert.deepEqual(H.statusOf(null), { level: 0, dot: 'grey', text: 'Not played yet' });
  const ok = H.statusOf({ successes: 9, failures: 1, totalLoadMs: 21600 });
  assert.equal(ok.dot, 'green');
  assert.match(ok.text, /83% success · 2\.4s avg/);
  const shaky = H.statusOf({ successes: 1, failures: 1, totalLoadMs: 4000 });
  assert.equal(shaky.dot, 'amber');
});

// ---------- on-disk store (Android source_health_v1 shape) ----------

function tmpStoreDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-health-test-'));
}

test('health snapshot uses the Android entries shape and round-trips', () => {
  const store = new SourceHealthStore(tmpStoreDir());
  store.recordSuccess('RepoA', 1200);
  store.recordSuccess('RepoA', 800);
  store.recordFailure('RepoA');
  const snap = store.readHealthSnapshot();
  assert.deepEqual(Object.keys(snap), ['entries']);
  assert.deepEqual(snap.entries.RepoA, { successes: 2, failures: 1, totalLoadMs: 2000 });
});

test('load observations are clamped (0..120s) and counters capped at 1000', () => {
  const store = new SourceHealthStore(tmpStoreDir());
  store.recordSuccess('RepoA', 999999);
  assert.equal(store.readHealth().RepoA.totalLoadMs, 120000);
  store.recordSuccess('RepoA', -5);
  assert.equal(store.readHealth().RepoA.totalLoadMs, 120000); // clamped to 0
  for (let i = 0; i < 1005; i += 1) store.recordFailure('RepoB');
  assert.equal(store.readHealth().RepoB.failures, 1000);
});

test('recordFailure on a fresh provider creates a bare entry', () => {
  const store = new SourceHealthStore(tmpStoreDir());
  store.recordFailure('RepoX');
  assert.deepEqual(store.readHealth().RepoX, { successes: 0, failures: 1, totalLoadMs: 0 });
});

test('last-working cache: set, get, cap at 300 entries, recency refresh', () => {
  const store = new SourceHealthStore(tmpStoreDir());
  for (let i = 0; i < 305; i += 1) store.cacheLastWorking(`c:title-${i}`, `Repo${i}`);
  const all = store.readLastWorking();
  assert.equal(Object.keys(all).length, 300);
  assert.equal(all['c:title-0'], undefined, 'eldest entry is dropped past the cap');
  // re-set an existing key: it is kept and refreshed
  store.cacheLastWorking('c:title-100', 'RepoX');
  assert.equal(store.cachedLastWorking('c:title-100'), 'RepoX');
  assert.equal(Object.keys(store.readLastWorking()).length, 300);
});

test('corrupt health file degrades to empty and is moved aside', () => {
  const dir = tmpStoreDir();
  fs.writeFileSync(path.join(dir, 'source-health.json'), '{ not json');
  const store = new SourceHealthStore(dir);
  assert.deepEqual(store.readHealth(), {});
  assert.equal(fs.readdirSync(dir).some((n) => n.includes('.corrupt-')), true);
});

test('cacheKeyOf is what the renderer uses for titles', () => {
  assert.equal(cacheKeyOf('Blade Runner 2049'), 'c:blade runner');
  assert.equal(cacheKeyOf('1917'), 'c:1917');
});

test('store refuses prototype-hostile provider/cache keys instead of polluting objects', () => {
  const store = new SourceHealthStore(tmpStoreDir());
  const health = store.recordSuccess('__proto__', 100);
  assert.equal(Object.keys(health).length, 0, 'no entry is written for __proto__');
  assert.equal({}.successes, undefined, 'Object.prototype untouched');
  store.recordFailure('constructor');
  assert.equal(Object.keys(store.readHealth()).length, 0);
  store.cacheLastWorking('__proto__', 'RepoA');
  store.cacheLastWorking('c:ok', '__proto__');
  assert.equal(store.cachedLastWorking('c:ok'), null);
  assert.equal(store.cachedLastWorking('__proto__'), null);
  assert.equal({}.x, undefined, 'no prototype pollution from cache writes');
});

test('store caps oversized provider and cache keys', () => {
  const store = new SourceHealthStore(tmpStoreDir());
  const hugeName = 'P'.repeat(5000);
  const health = store.recordSuccess(hugeName, 10);
  assert.equal(Object.keys(health)[0].length, 200);
  store.cacheLastWorking('k'.repeat(5000), 'RepoA');
  assert.equal(Object.keys(store.readLastWorking())[0].length, 512);
});
