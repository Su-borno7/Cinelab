'use strict';
/**
 * Cinelab — "circuit breaker" for the Home sweep.
 *
 * Home asks every provider that has a home page. Providers that are broken (dead site,
 * missing extension) used to be asked again on every visit and each one cost up to 30 s of
 * waiting. After FAIL_LIMIT failures in a row a provider is skipped for COOLDOWN_MS;
 * providers that answered recently are asked first so the page fills up quickly.
 *
 * Pure functions over a plain object `{ [providerId]: { fails, lastOk, until } }`, so they
 * run in the renderer (window.CinelabHomeBreaker) and under `node --test`.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.CinelabHomeBreaker = mod;
}(typeof self !== 'undefined' ? self : this, function () {
  const FAIL_LIMIT = 2;
  const COOLDOWN_MS = 30 * 60 * 1000;
  const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

  function entry(state, id) {
    if (!Object.prototype.hasOwnProperty.call(state, id)) state[id] = { fails: 0, lastOk: 0, until: 0 };
    return state[id];
  }

  function has(state, id) {
    return Object.prototype.hasOwnProperty.call(state, id) ? state[id] : null;
  }

  /** True while the provider is cooling down after repeated failures. */
  function shouldSkip(state, id, now) {
    const e = has(state, id);
    return !!(e && e.until && e.until > now);
  }

  function recordFailure(state, id, now) {
    const e = entry(state, id);
    e.fails += 1;
    if (e.fails >= FAIL_LIMIT) e.until = now + COOLDOWN_MS;
    return e;
  }

  function recordSuccess(state, id, now) {
    const e = entry(state, id);
    e.fails = 0;
    e.until = 0;
    e.lastOk = now;
    return e;
  }

  /** Providers that answered before go first; everything else keeps its original order. */
  function order(items, state, getId) {
    return items
      .map((item, index) => {
        const e = has(state, getId(item));
        return { item, index, known: e && e.lastOk > 0 ? 1 : 0 };
      })
      .sort((a, b) => (b.known - a.known) || (a.index - b.index))
      .map((x) => x.item);
  }

  /** Forget entries that have been quiet for a week so the stored object stays small. */
  function prune(state, now) {
    for (const id of Object.keys(state)) {
      const e = state[id];
      const last = Math.max(e.lastOk || 0, e.until || 0);
      if (!e || (last && now - last > KEEP_MS)) delete state[id];
    }
    return state;
  }

  return { FAIL_LIMIT, COOLDOWN_MS, shouldSkip, recordFailure, recordSuccess, order, prune };
}));
