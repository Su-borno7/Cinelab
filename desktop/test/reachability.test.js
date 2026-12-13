'use strict';
/**
 * Reachability contract tests (Section 8 + review hardening).
 * Semantics: ANY HTTP response = alive; only timeout/connection errors fail;
 * failures must be time-separated (≥ separationMs) to count; state persists.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  Reachability,
  applyJsdelivrProxy,
  isRawHost,
  FAILURES_BEFORE_PROXY,
  FAILURE_SEPARATION_MS,
} = require('../src/main/reachability');

const RAW = 'https://raw.githubusercontent.com/o/r/main/repo.json';
const JSDELIVR = 'https://cdn.jsdelivr.net/gh/o/r@main/repo.json';

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-reachability-'));
}

test('applyJsdelivrProxy rewrites only raw.githubusercontent.com URLs', () => {
  assert.equal(applyJsdelivrProxy(RAW, true), JSDELIVR);
  assert.equal(applyJsdelivrProxy(RAW, false), RAW);
  assert.equal(applyJsdelivrProxy('https://example.com/x', true), 'https://example.com/x');
});

test('isRawHost recognizes only the raw host', () => {
  assert.equal(isRawHost(RAW), true);
  assert.equal(isRawHost('https://github.com/o/r/raw/main/x'), false);
  assert.equal(isRawHost('not a url'), false);
});

test('probe: ANY HTTP response counts as reachable — even 4xx/5xx', async () => {
  for (const status of [200, 301, 404, 403, 451, 500]) {
    const r = new Reachability({ fetchImpl: async () => ({ body: { cancel: async () => {} }, status }), timeoutMs: 50 });
    assert.equal(await r.probeOnce(), true, `status ${status} must count as reachable`);
    assert.equal(r.consecutiveFailures, 0);
  }
});

test('probe: timeout/connection error counts as failure, never throws', async () => {
  const r = new Reachability({ fetchImpl: async () => { throw new Error('ECONNRESET'); }, timeoutMs: 50, now: () => 1_000_000 });
  assert.equal(await r.probeOnce(), false);
  assert.equal(r.consecutiveFailures, 1);
  assert.equal(r.shouldUseJsdelivr(false), false, 'one failure must not engage the proxy');
});

test('time separation: burst failures inside separationMs count as ONE incident', async () => {
  let t = 1_000_000;
  const r = new Reachability({ fetchImpl: async () => { throw new Error('ETIMEDOUT'); }, timeoutMs: 50, now: () => t, separationMs: 60_000 });
  await r.probeOnce();          // t = 1_000_000 → failure #1
  assert.equal(r.consecutiveFailures, 1);
  await r.probeOnce();          // same millisecond — burst folded
  assert.equal(r.consecutiveFailures, 1, 'burst failure must fold, not count twice');
  r.noteFetchNetworkFailure(RAW); // also same millisecond — still one incident
  assert.equal(r.consecutiveFailures, 1);
  assert.equal(r.shouldUseJsdelivr(false), false);
  t += 61_000;                  // > 60 s later — separated in time
  await r.probeOnce();
  assert.equal(r.consecutiveFailures, 2, 'time-separated failure counts fully');
  assert.equal(r.shouldUseJsdelivr(false), true);
});

test('canonical double-failure across two launches: persists in stateFile', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'reachability.json');
  let t = 1_000_000;
  // Launch 1: probe fails
  const first = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, stateFile: file, now: () => t, timeoutMs: 50 });
  await first.probeOnce();
  assert.equal(first.consecutiveFailures, 1);
  // Launch 2: probe fails again (separated in time)
  t += 3_600_000;
  const second = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, stateFile: file, now: () => t, timeoutMs: 50 });
  assert.equal(second.consecutiveFailures, 1, 'state is shared across launches');
  await second.probeOnce();
  assert.equal(second.consecutiveFailures, 2);
  assert.equal(second.shouldUseJsdelivr(false), true, 'two consecutive time-separated failures engage the proxy');
  assert.equal(second.status().autoProxied, true);
});

test('a success anywhere resets the counter, also across restarts', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'reachability.json');
  let t = 5_000_000;
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, stateFile: file, now: () => t, timeoutMs: 50 });
  await r.probeOnce();
  assert.equal(r.consecutiveFailures, 1);
  t += 120_000;
  r.noteFetchSuccess(RAW); // host answered on a real fetch
  assert.equal(r.consecutiveFailures, 0);
  const r2 = new Reachability({ stateFile: file, now: () => t + 1 });
  assert.equal(r2.consecutiveFailures, 0, 'reset persists');
});

test('user jsdelivrProxy setting always wins — even with zero failures', () => {
  const r = new Reachability({ timeoutMs: 50 });
  assert.equal(r.shouldUseJsdelivr(true), true);
  assert.equal(r.resolveUrl(RAW, true), JSDELIVR);
  assert.equal(r.resolveUrl(RAW, false), RAW);
});

test('undoAutoProxy persists: auto switch stays off across restarts', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'reachability.json');
  let t = 7_000_000;
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, stateFile: file, now: () => t, timeoutMs: 50 });
  await r.probeOnce();                    // failure #1 (t)
  t += 120_000;
  await r.probeOnce();                    // failure #2 → auto-proxy engages
  assert.equal(r.shouldUseJsdelivr(false), true);
  r.undoAutoProxy();
  assert.equal(r.shouldUseJsdelivr(false), false);
  // Restart with two more time-separated failures — undo must hold
  t += 120_000;
  const r2 = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, stateFile: file, now: () => t, timeoutMs: 50 });
  assert.equal(r2.forceRaw, true, 'undo persisted across launches');
  assert.equal(r2.shouldUseJsdelivr(false), false);
  await r2.probeOnce();
  t += 120_000;
  await r2.probeOnce();
  assert.equal(r2.shouldUseJsdelivr(false), false, 'undo pins raw despite later failures');
});

test('onAutoProxy fires exactly once per engagement, and autoProxied persists', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'reachability.json');
  let t = 9_000_000;
  let fired = 0;
  const opts = () => ({ fetchImpl: async () => { throw new Error('x'); }, stateFile: file, now: () => t, timeoutMs: 50, onAutoProxy: () => { fired += 1; } });
  const r1 = new Reachability(opts());
  await r1.probeOnce();                   // #1
  t += 120_000;
  await r1.probeOnce();                   // #2 → fires
  assert.equal(fired, 1);
  t += 120_000;
  await r1.probeOnce();                   // #3 — already proxied, must not refire
  assert.equal(fired, 1);
  // After a restart, the stored autoProxied state must still suppress refires
  const r2 = new Reachability(opts());
  t += 120_000;
  await r2.probeOnce();
  assert.equal(fired, 1, 'autoProxied persisted — no repeated toasts');
});

test('onAutoProxy fires only on the engagement transition', async () => {
  let t = 100_000;
  let fired = 0;
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, now: () => t, separationMs: 1_000, onAutoProxy: () => { fired += 1; } });
  await r.probeOnce();
  t += 2_000;
  await r.probeOnce();
  t += 2_000;
  r.noteFetchNetworkFailure(RAW);
  assert.equal(fired, 1);
});

test('noteFetchNetworkFailure ignores non-raw URLs', () => {
  const r = new Reachability({ timeoutMs: 50, now: () => 1_000 });
  r.noteFetchNetworkFailure('https://cdn.jsdelivr.net/gh/o/r@main/x.json');
  r.noteFetchNetworkFailure('https://example.com/y.json');
  assert.equal(r.consecutiveFailures, 0);
});

test('probeInBackground resolves without throwing', async () => {
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, timeoutMs: 50 });
  assert.equal(await r.probeInBackground(), false);
});

test('status() reports the persisted counter and flags', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'reachability.json');
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, stateFile: file, now: () => 42_000, timeoutMs: 50 });
  await r.probeOnce();
  const s = r.status();
  assert.equal(s.consecutiveFailures, 1);
  assert.equal(s.forceRaw, false);
  assert.equal(s.autoProxied, false);
  const r2 = new Reachability({ stateFile: file, now: () => 42_000 });
  assert.equal(r2.status().consecutiveFailures, 1, 'counter survives restart');
});

test('corrupt state file is moved aside and starts clean', async () => {
  const dir = tmpDir();
  const file = path.join(dir, 'reachability.json');
  fs.writeFileSync(file, '{ not json');
  const r = new Reachability({ stateFile: file, now: () => 1_000 });
  assert.equal(r.consecutiveFailures, 0);
  assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('reachability.json.corrupt-')).length, 1);
});

test('HTTP error responses on real fetches count as alive (reset via noteFetchSuccess)', () => {
  const r = new Reachability({ timeoutMs: 50, now: () => 1_000 });
  r.noteFetchNetworkFailure(RAW);
  assert.equal(r.consecutiveFailures, 1);
  r.noteFetchSuccess(RAW); // caller saw err.status — host answered
  assert.equal(r.consecutiveFailures, 0);
});
