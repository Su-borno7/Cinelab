'use strict';
/**
 * Cinelab — reachability probe for raw.githubusercontent.com (port of the
 * Android "is the host reachable before trusting it" idea).
 *
 * Behaviour contract:
 *  - Probe a stable, non-project-owned raw.githubusercontent URL with a 5 s
 *    timeout. ANY HTTP response — whatever the status — counts as reachable.
 *    Only timeouts / connection errors count as failure.
 *  - The probe (and every failure observed on real raw fetches) feeds one
 *    consecutive-failure counter. raw is only considered unreachable after
 *    FAILURES_BEFORE_PROXY (2) consecutive failures; a success resets it.
 *  - Automatic jsDelivr rewriting happens ONLY after those 2 consecutive
 *    failures — never preemptively. The user's jsdelivrProxy setting stays:
 *    when it is ON, jsDelivr is always used (explicit opt-in, unchanged).
 *    Auto-switching can be undone (undoForceRaw) which pins raw for the session.
 *  - The probe never blocks startup — call probeInBackground() and forget it.
 */
const DESKTOP_UA =
  'Cinelab/1.0.0 (+https://github.com/Su-borno7/Cinelab)';

const PROBE_URL = 'https://raw.githubusercontent.com/github/gitignore/main/Node.gitignore';
const PROBE_TIMEOUT_MS = 5_000;
const FAILURES_BEFORE_PROXY = 2;

/** raw.githubusercontent.com URL pointing at githubusercontent content that may go through jsDelivr. */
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

class Reachability {
  /**
   * @param {object} [opts]
   *   fetchImpl: fetch-like (defaults to global fetch) — injected for tests
   *   onAutoProxy: () => void — fired once when the counter crosses the threshold
   *   probeUrl / timeoutMs: override knobs for tests
   */
  constructor({ fetchImpl, onAutoProxy, probeUrl = PROBE_URL, timeoutMs = PROBE_TIMEOUT_MS, failuresBeforeProxy = FAILURES_BEFORE_PROXY } = {}) {
    this.fetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this.probeUrl = probeUrl;
    this.timeoutMs = timeoutMs;
    this.failuresBeforeProxy = failuresBeforeProxy;
    this.onAutoProxy = onAutoProxy || (() => {});
    this.consecutiveFailures = 0;
    this.forceRaw = false;      // user undid the auto switch — pin raw for the session
    this.autoProxied = false;   // true once we auto-switched (for reporting/tests)
    this.lastProbeAt = 0;
    this.lastProbeOk = null;    // null = never probed
  }

  /** One probe. ANY HTTP response → true; timeout/connection error → false. Never throws. */
  async probeOnce() {
    if (!this.fetch) { this.lastProbeOk = false; this.lastProbeAt = Date.now(); return false; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`probe timed out after ${this.timeoutMs}ms`)), this.timeoutMs);
    try {
      const res = await this.fetch(this.probeUrl, {
        signal: controller.signal,
        redirect: 'follow',
        headers: { 'User-Agent': DESKTOP_UA, Accept: '*/*' },
      });
      // Release the socket immediately — the status alone is the answer.
      try { if (res.body && typeof res.body.cancel === 'function') await res.body.cancel(); } catch { /* ignore */ }
      this._noteResult(true);
      return true;
    } catch {
      this._noteResult(false);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  _noteResult(ok) {
    this.lastProbeAt = Date.now();
    this.lastProbeOk = ok;
    if (ok) { this.consecutiveFailures = 0; return; }
    this.consecutiveFailures += 1;
    this._maybeAutoProxy();
  }

  _maybeAutoProxy() {
    if (this.autoProxied) return;
    if (this.consecutiveFailures >= this.failuresBeforeProxy && !this.forceRaw) {
      this.autoProxied = true;
      try { this.onAutoProxy(); } catch { /* listener must not break the flow */ }
    }
  }

  /**
   * Fire the probe without awaiting it — call during startup. Resolves when
   * the probe completes but nothing depends on the result synchronously.
   */
  probeInBackground() {
    return this.probeOnce().catch(() => false);
  }

  /** Record the outcome of a real raw.githubusercontent.com fetch. */
  noteFetchSuccess(url) {
    if (!isRawHost(url)) return;
    this.consecutiveFailures = 0;
    this.lastProbeOk = true;
  }

  /** Network-level failure (NOT an HTTP error response) for a raw URL. */
  noteFetchNetworkFailure(url) {
    if (!isRawHost(url)) return;
    this.consecutiveFailures += 1;
    this._maybeAutoProxy();
  }

  /** True when requests to raw should be routed through jsDelivr right now. */
  shouldUseJsdelivr(userProxySetting) {
    if (userProxySetting) return true;           // explicit opt-in — always wins
    if (this.forceRaw) return false;             // user undid the auto switch
    return this.consecutiveFailures >= this.failuresBeforeProxy;
  }

  /** Decide the effective URL for an outgoing request. */
  resolveUrl(url, userProxySetting) {
    return applyJsdelivrProxy(url, this.shouldUseJsdelivr(userProxySetting));
  }

  /** Undo the auto switch — pins raw.githubusercontent.com for this session. */
  undoAutoProxy() {
    this.forceRaw = true;
    this.consecutiveFailures = 0;
    return true;
  }
}

module.exports = {
  Reachability,
  applyJsdelivrProxy,
  isRawHost,
  PROBE_URL,
  PROBE_TIMEOUT_MS,
  FAILURES_BEFORE_PROXY,
};
