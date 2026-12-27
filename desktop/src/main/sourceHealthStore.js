'use strict';
/**
 * Cinelab — per-provider reliability statistics and the last-working-source
 * cache (Android `source_health_v1` / `source_last_working_v1` analogues).
 *
 * Shapes (identical to Android, on disk under <userData>/store/):
 *   source-health.json        {"entries":{"<provider>":{"successes":n,"failures":n,"totalLoadMs":n}}}
 *   source-last-working.json  {"entries":{"c:<normalized-title>":"<provider>"}}
 *
 * All operations are best-effort and never throw: a corrupt cache is treated
 * as empty (and, per the Store hardening, moved aside as *.corrupt-<ts>).
 */
const fs = require('fs');
const path = require('path');
const { Store, isUnsafeKey } = require('./store');

const MAX_COUNT = 1000; // per-provider counter cap (matches Android MAX_COUNT)
const MAX_LOAD_MS = 120000; // clamp for a single observation
const MAX_CACHE_ENTRIES = 300; // last-working entries cap (matches Android)
const MAX_PROVIDER_LEN = 200; // provider/internalName length cap
const MAX_CACHE_KEY_LEN = 512; // last-working cache key cap

class SourceHealthStore {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.health = new Store(path.join(dir, 'source-health.json'));
    this.lastWorking = new Store(path.join(dir, 'source-last-working.json'));
  }

  /** { entries: { [provider]: { successes, failures, totalLoadMs } } } */
  readHealthSnapshot() {
    const raw = this.health.get('entries', {});
    const entries = {};
    if (raw && typeof raw === 'object') {
      for (const [provider, entry] of Object.entries(raw)) {
        if (isUnsafeKey(provider)) continue;
        const e = normalizeEntry(entry);
        if (e) entries[provider] = e;
      }
    }
    return { entries };
  }

  readHealth() {
    return this.readHealthSnapshot().entries;
  }

  readLastWorking() {
    const raw = this.lastWorking.get('entries', {});
    const entries = {};
    if (raw && typeof raw === 'object') {
      for (const [key, provider] of Object.entries(raw)) {
        if (isUnsafeKey(key) || isUnsafeKey(provider)) continue;
        if (typeof provider === 'string' && provider) entries[key] = provider;
      }
    }
    return entries;
  }

  recordSuccess(provider, loadMs) {
    const name = String(provider || '').trim().slice(0, MAX_PROVIDER_LEN);
    if (!name || isUnsafeKey(name)) return this.readHealth();
    const entries = this.readHealth();
    const prev = entries[name] || { successes: 0, failures: 0, totalLoadMs: 0 };
    const clamped = Number.isFinite(loadMs) ? Math.min(Math.max(Math.trunc(loadMs), 0), MAX_LOAD_MS) : 0;
    entries[name] = {
      successes: Math.min(prev.successes + 1, MAX_COUNT),
      failures: prev.failures,
      totalLoadMs: prev.totalLoadMs + clamped,
    };
    this.health.set('entries', entries);
    return entries;
  }

  recordFailure(provider) {
    const name = String(provider || '').trim().slice(0, MAX_PROVIDER_LEN);
    if (!name || isUnsafeKey(name)) return this.readHealth();
    const entries = this.readHealth();
    const prev = entries[name] || { successes: 0, failures: 0, totalLoadMs: 0 };
    entries[name] = {
      successes: prev.successes,
      failures: Math.min(prev.failures + 1, MAX_COUNT),
      totalLoadMs: prev.totalLoadMs,
    };
    this.health.set('entries', entries);
    return entries;
  }

  cachedLastWorking(cacheKey) {
    const key = String(cacheKey || '').slice(0, MAX_CACHE_KEY_LEN);
    if (!key || isUnsafeKey(key)) return null;
    return this.readLastWorking()[key] || null;
  }

  cacheLastWorking(cacheKey, provider) {
    const key = String(cacheKey || '').slice(0, MAX_CACHE_KEY_LEN);
    const name = String(provider || '').trim().slice(0, MAX_PROVIDER_LEN);
    if (!key || !name || isUnsafeKey(key) || isUnsafeKey(name)) return this.readLastWorking();
    const entries = this.readLastWorking();
    // refresh recency: delete before re-insert (insertion order = LRU)
    delete entries[key];
    entries[key] = name;
    const keys = Object.keys(entries);
    while (keys.length > MAX_CACHE_ENTRIES) {
      const eldest = keys.shift();
      delete entries[eldest];
    }
    this.lastWorking.set('entries', entries);
    return entries;
  }
}

function normalizeEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const num = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : 0;
  };
  return {
    successes: Math.min(num(entry.successes), MAX_COUNT),
    failures: Math.min(num(entry.failures), MAX_COUNT),
    totalLoadMs: Math.min(num(entry.totalLoadMs), MAX_LOAD_MS * MAX_COUNT),
  };
}

module.exports = { SourceHealthStore, MAX_COUNT, MAX_LOAD_MS, MAX_CACHE_ENTRIES };
