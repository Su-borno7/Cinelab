'use strict';
/**
 * Reachability contract tests (Section 8).
 * Probe semantics: ANY HTTP response = alive; only timeout/connection errors
 * count as failure. jsDelivr engages automatically only after 2 consecutive
 * failures; the user's jsdelivrProxy setting always wins.
 */
const test = require('node:test');
const assert = require('node:assert');

const {
  Reachability,
  applyJsdelivrProxy,
  isRawHost,
  FAILURES_BEFORE_PROXY,
} = require('../src/main/reachability');

const RAW = 'https://raw.githubusercontent.com/o/r/main/repo.json';
const JSDELIVR = 'https://cdn.jsdelivr.net/gh/o/r@main/repo.json';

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

test('probe: ANY HTTP response counts as reachable — even 404/500', async () => {
  for (const status of [200, 301, 404, 403, 451, 500]) {
    const r = new Reachability({ fetchImpl: async () => ({ body: { cancel: async () => {} }, status }), timeoutMs: 50 });
    assert.equal(await r.probeOnce(), true, `status ${status} must count as reachable`);
    assert.equal(r.consecutiveFailures, 0);
  }
});

test('probe: timeout/connection error counts as failure, never throws', async () => {
  const r = new Reachability({ fetchImpl: async () => { throw new Error('ECONNRESET'); }, timeoutMs: 50 });
  assert.equal(await r.probeOnce(), false);
  assert.equal(r.consecutiveFailures, 1);
  assert.equal(r.shouldUseJsdelivr(false), false, 'one failure must not engage the proxy');
});

test('prove the counter: exactly FAILURES_BEFORE_PROXY consecutive failures before auto-proxy', async () => {
  const r = new Reachability({ fetchImpl: async () => { throw new Error('ETIMEDOUT'); }, timeoutMs: 50 });
  assert.equal(FAILURES_BEFORE_PROXY, 2);
  await r.probeOnce();
  assert.equal(r.shouldUseJsdelivr(false), false);
  await r.probeOnce();
  assert.equal(r.autoProxied, true);
  assert.equal(r.shouldUseJsdelivr(false), true);
});

test('a success anywhere resets the counter', async () => {
  const r = new Reachability({ fetchImpl: async () => { throw new Error('ETIMEDOUT'); }, timeoutMs: 50 });
  await r.probeOnce();
  assert.equal(r.consecutiveFailures, 1);
  r.noteFetchSuccess(RAW); // a real fetch answered — host is alive
  assert.equal(r.consecutiveFailures, 0);
  assert.equal(r.shouldUseJsdelivr(false), false);
});

test('HTTP error responses on real fetches count as reachable (err.status set)', () => {
  const r = new Reachability({ timeoutMs: 50 });
  r.noteFetchNetworkFailure(RAW);
  assert.equal(r.consecutiveFailures, 1);
  // fetchJson attaches .status on HTTP errors — caller treats it as alive
  r.noteFetchSuccess(RAW);
  assert.equal(r.consecutiveFailures, 0);
});

test('network-level failures on jsdelivr/non-raw URLs do not move the counter', () => {
  const r = new Reachability({ timeoutMs: 50 });
  r.noteFetchNetworkFailure('https://cdn.jsdelivr.net/gh/o/r@main/x.json');
  r.noteFetchNetworkFailure('https://example.com/y.json');
  assert.equal(r.consecutiveFailures, 0);
});

test('user jsdelivrProxy setting always wins — even with zero failures', () => {
  const r = new Reachability({ timeoutMs: 50 });
  assert.equal(r.shouldUseJsdelivr(true), true);
  assert.equal(r.resolveUrl(RAW, true), JSDELIVR);
  assert.equal(r.resolveUrl(RAW, false), RAW);
});

test('undoAutoProxy pins raw for the session and clears the counter', async () => {
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, timeoutMs: 50 });
  await r.probeOnce();
  await r.probeOnce();
  assert.equal(r.shouldUseJsdelivr(false), true);
  r.undoAutoProxy();
  assert.equal(r.shouldUseJsdelivr(false), false, 'auto proxy must stay off after undo');
  assert.equal(r.consecutiveFailures, 0);
  // …and later network failures still cannot re-enable it this session
  await r.probeOnce();
  await r.probeOnce();
  assert.equal(r.shouldUseJsdelivr(false), false);
});

test('onAutoProxy fires exactly once when crossing the threshold', async () => {
  let fired = 0;
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, timeoutMs: 50, onAutoProxy: () => { fired += 1; } });
  await r.probeOnce();
  await r.probeOnce();
  await r.probeOnce();
  r.noteFetchNetworkFailure(RAW);
  assert.equal(fired, 1);
});

test('probeInBackground resolves without throwing', async () => {
  const r = new Reachability({ fetchImpl: async () => { throw new Error('x'); }, timeoutMs: 50 });
  const ok = await r.probeInBackground();
  assert.equal(ok, false);
});
