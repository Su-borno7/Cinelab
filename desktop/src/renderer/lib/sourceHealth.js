'use strict';
/**
 * Cinelab — source health ranking (pure port of Android SourceHealth).
 *
 * Statistics live in <userData>/store/source-health.json (see
 * src/main/sourceHealthStore.js). This module is dependency-free so it can run
 * in the renderer (window.CinelabSourceHealth) and under `node --test`.
 *
 * Ranking key (identical to Android `SourceHealth.ranked`):
 *   (cached last-working for this title ? 1000 : 0) + Laplace success rate − latency penalty
 * where Laplace rate = (successes + 1) / (successes + failures + 2),
 * latency penalty = min(0.4, avgLoadMs / 30000), unknown average = 4000ms.
 * Ties keep input order (stable).
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.CinelabSourceHealth = mod;
}(typeof self !== 'undefined' ? self : this, function () {

  const UNKNOWN_AVERAGE_LOAD_MS = 4000;

  function successRate(entry) {
    if (!entry) return 0.5;
    const successes = Number(entry.successes) || 0;
    const failures = Number(entry.failures) || 0;
    return (successes + 1) / (successes + failures + 2);
  }

  function averageLoadMs(entry) {
    if (!entry) return UNKNOWN_AVERAGE_LOAD_MS;
    const successes = Number(entry.successes) || 0;
    const total = Number(entry.totalLoadMs) || 0;
    return successes > 0 ? total / successes : UNKNOWN_AVERAGE_LOAD_MS;
  }

  function totalPlays(entry) {
    if (!entry) return 0;
    return (Number(entry.successes) || 0) + (Number(entry.failures) || 0);
  }

  /** Grey (0) = no data · green (1) = good · amber (2) = shaky · red (3) = failing. */
  function healthLevel(entry) {
    if (!entry || totalPlays(entry) === 0) return 0;
    const rate = successRate(entry);
    if (rate >= 0.75) return 1;
    if (rate >= 0.45) return 2;
    return 3;
  }

  function rankKey(source, cacheKey, health, cache) {
    const entry = health[source.apiName];
    const rate = successRate(entry);
    const latency = averageLoadMs(entry);
    const latencyPenalty = Math.min(0.4, Math.max(0, latency / 30000));
    const cached = cache && cacheKey ? cache[cacheKey] : null;
    return (cached && cached === source.apiName ? 1000 : 0) + rate - latencyPenalty;
  }

  /**
   * Orders sources from most to least preferable. The source the user last
   * successfully used (or explicitly picked) for this title wins outright;
   * otherwise providers are ranked by Laplace-smoothed success rate with a
   * small penalty for high average latency. Stable: ties keep input order.
   */
  function rankSources(sources, cacheKey, health = {}, cache = {}) {
    const list = Array.isArray(sources) ? sources.slice() : [];
    if (list.length <= 1) return list;
    return list
      .map((source, index) => ({ source, index, key: rankKey(source, cacheKey, health, cache) }))
      .sort((a, b) => (b.key - a.key) || (a.index - b.index))
      .map(({ source }) => source);
  }

  /** Picker display helpers (Android SourceSheetBuilder analogue). */
  function statusOf(entry) {
    if (!entry || totalPlays(entry) === 0) {
      return { level: 0, dot: 'grey', text: 'Not played yet' };
    }
    const rate = successRate(entry);
    const avg = averageLoadMs(entry);
    const level = healthLevel(entry);
    const dot = level === 1 ? 'green' : level === 2 ? 'amber' : 'red';
    return {
      level,
      dot,
      text: `${Math.round(rate * 100)}% success · ${(avg / 1000).toFixed(1)}s avg`,
      successRate: rate,
      averageLoadMs: avg,
    };
  }

  return {
    UNKNOWN_AVERAGE_LOAD_MS,
    successRate,
    averageLoadMs,
    totalPlays,
    healthLevel,
    rankSources,
    statusOf,
  };
}));
