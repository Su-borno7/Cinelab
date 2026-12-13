'use strict';
/**
 * Cinelab — reachability probe for raw.githubusercontent.com.
 *
 * Semantics (agreed with review):
 *  - Probe a stable, non-project-owned raw.githubusercontent URL with a 5 s
 *    timeout, at startup, in the background. ANY HTTP response — whatever the
 *    status — counts as reachable. Only timeouts / connection errors fail.
 *  - Failures only count toward the automatic jsDelivr switch when they are
 *    SEPARATED IN TIME (default: 60 s apart). A burst of failures inside one
 *    launch is one incident: the probe failing and a fetch failing 2 s later
 *    must NOT flip the proxy. The canonical double-failure is "two launches in
 *    a row" (or two network incidents ≥ 60 s apart).
 *  - The counter, the last-failure timestamp, the auto-proxy decision and a
 *    user's explicit undo are persisted in `<userData>/reachability.json`, so
 *    the state survives restarts (corrupt file moved aside, never overwritten).
 *  - The user's jsdelivrProxy setting always wins (explicit opt-in), as before.
 *  - Auto-switching is undone via undoAutoProxy(): pins raw for the session AND
 *    persists the undo, so the auto-switch stays off until the user re-enables
 *    it via the setting (or deletes the state file).
 *  - The probe never blocks startup — call probeInBackground() and forget it.
 *
 * Passing `stateFile: null` (or omitting it) keeps the state purely in memory —
 * used by tests.
 */
const fs = require('fs');
const path = require('path');

const DESKTOP_UA = 'Cinelab/1.0.0 (+https://github.com/Su-borno7/Cinelab)';

const PROBE_URL = 'https://raw.githubusercontent.com/github/gitignore/main/Node.gitignore';
const PROBE_TIMEOUT_MS = 5_000;
const FAILURES_BEFORE_PROXY = 2;
const FAILURE_SEPARATION_MS = 60_000;

function applyJsdelivrProxy(url, enabled) {
  if (!enabled) return url;
  const m = /^https:\/\/raw\.githubusercontent\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)\/(.*)$/.exec(url);
  return m ? `https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}` : url;
}

function isRawHost(url) {
  try {
    return new URL(String(url)).hostname === 'raw.githubusercontent.com';
  } catch {
    return false;
  }
}

function readStateFile(file) {
  if (!file) return { consecutiveFailures: 0, lastFailureAt: 0, forceRaw: false, autoProxied: false };
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      consecutiveFailures: Number.isFinite(parsed && parsed.consecutiveFailures) ? parsed.consecutiveFailures : 0,
      lastFailureAt: Number.isFinite(parsed && parsed.lastFailureAt) ? parsed.lastFailureAt : 0,
      forceRaw: !!(parsed && parsed.forceRaw),
      autoProxied: !!(parsed && parsed.autoProxied),
    };
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* keep whatever is there */ }
      console.warn('[reachability] corrupt state file moved aside:', err.message || err);
    }
    return { consecutiveFailures: 0, lastFailureAt: 0, forceRaw: false, autoProxied: false };
  }
}

function writeStateFile(file, state) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn('[reachability] could not persist state:', err.message || err);
  }
}

class Reachability {
  /**
   * @param {object} [opts]
   *   fetchImpl: fetch-like (defaults to global fetch)
   *   stateFile: path for persistence — omit/null for memory-only (tests)
   *   onAutoProxy: () => void — fired once per auto-switch engagement
   *   separationMs / timeoutMs / probeUrl / failuresBeforeProxy: knobs (tests)
   *   now: () => ms epoch (tests)
   */
  constructor({ fetchImpl, stateFile = null, onAutoProxy, probeUrl = PROBE_URL, timeoutMs = PROBE_TIMEOUT_MS, failuresBeforeProxy = FAILURES_BEFORE_PROXY, separationMs = FAILURE_SEPARATION_MS, now = () => Date.now() } = {}) {
    this.fetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.probeUrl = probeUrl;
    this.timeoutMs = timeoutMs;
    this.failuresBeforeProxy = failuresBeforeProxy;
    this.separationMs = separationMs;
    this.now = now;
    this.stateFile = stateFile;
    this.onAutoProxy = onAutoProxy || (() => {});
    const persisted = readStateFile(stateFile);
    this.consecutiveFailures = persisted.consecutiveFailures;
    this.lastFailureAt = persisted.lastFailureAt;
    this.forceRaw = persisted.forceRaw;
    this.autoProxied = persisted.autoProxied;
    this.lastProbeAt = 0;
    this.lastProbeOk = null;
  }

  _state() {
    return {
      consecutiveFailures: this.consecutiveFailures,
      lastFailureAt: this.lastFailureAt,
      forceRaw: this.forceRaw,
      autoProxied: this.autoProxied,
    };
  }

  _persist() {
    writeStateFile(this.stateFile, this._state());
  }

  /** Record a network-level failure. Folds bursts: a failure younger than separationMs is the same incident. */
  noteFetchNetworkFailure(url) {
    if (!isRawHost(url)) return;
    this._noteFailure();
  }

  _noteFailure() {
    const now = this.now();
    if (this.lastFailureAt && now - this.lastFailureAt < this.separationMs) {
      this.lastProbeOk = false; // burst folded — the incident counts once
      return false;
    }
    this.consecutiveFailures += 1;
    this.lastFailureAt = now;
    this._maybeAutoProxy();
    this._persist();
    return true;
  }

  _maybeAutoProxy() {
    if (this.autoProxied) return;
    if (this.consecutiveFailures >= this.failuresBeforeProxy && !this.forceRaw) {
      this.autoProxied = true;
      try { this.onAutoProxy(); } catch { /* listener must not break the flow */ }
    }
  }

  /** Any answered HTTP response resets the consecutive-failure accounting. */
  noteFetchSuccess(url) {
    if (url && !isRawHost(url)) return;
    this.consecutiveFailures = 0;
    this.lastFailureAt = 0;
    this.lastProbeOk = true;
    this._persist();
  }

  /** One probe. ANY HTTP response → true; timeout/connection error → false. Never throws. */
  async probeOnce() {
    if (!this.fetch) { this.lastProbeAt = this.now(); this.lastProbeOk = false; return false; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`probe timed out after ${this.timeoutMs}ms`)), this.timeoutMs);
    try {
      const res = await this.fetch(this.probeUrl, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'User-Agent': DESKTOP_UA, Accept: '*/*' },
      });
      try { if (res.body && typeof res.body.cancel === 'function') await res.body.cancel(); } catch { /* ignore */ }
      this.lastProbeOk = true;
      this.noteFetchSuccess(null); // any HTTP response resets the counter
      return true;
    } catch {
      this.lastProbeOk = false;
      this.lastProbeAt = this.now();
      this._noteFailure();
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  probeInBackground() {
    return this.probeOnce().catch(() => false);
  }

  /** True when requests to raw should be routed through jsDelivr right now. */
  shouldUseJsdelivr(userProxySetting) {
    if (userProxySetting) return true;           // explicit opt-in — always wins
    if (this.forceRaw) return false;             // user undid the auto switch (persisted)
    return this.consecutiveFailures >= this.failuresBeforeProxy;
  }

  /** Decide the effective URL for an outgoing request. */
  resolveUrl(url, userProxySetting) {
    return applyJsdelivrProxy(url, this.shouldUseJsdelivr(userProxySetting));
  }

  /** Undo the auto switch — pins raw.githubusercontent.com and persists the undo. */
  undoAutoProxy() {
    this.forceRaw = true;
    this.consecutiveFailures = 0;
    this.lastFailureAt = 0;
    this._persist();
    return true;
  }

  /** Snapshot for diagnostics/tests. */
  status() {
    return {
      consecutiveFailures: this.consecutiveFailures,
      lastFailureAt: this.lastFailureAt,
      forceRaw: this.forceRaw,
      autoProxied: this.autoProxied,
      lastProbeAt: this.lastProbeAt,
      lastProbeOk: this.lastProbeOk,
    };
  }
}

module.exports = {
  Reachability,
  applyJsdelivrProxy,
  isRawHost,
  PROBE_URL,
  PROBE_TIMEOUT_MS,
  FAILURES_BEFORE_PROXY,
  FAILURE_SEPARATION_MS,
};
