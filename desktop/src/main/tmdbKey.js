'use strict';
/**
 * Cinelab — TMDB API key sourced from the Cinelab GitHub repository.
 *
 * Instead of asking every user to paste their own themoviedb.org key, the app
 * downloads it at runtime from a single, documented file in the public Cinelab
 * repository (raw.githubusercontent.com) — the same exposure model as the
 * Android build, where the key ships inside the APK (BuildConfig.TMDB_API_KEY
 * from the CI secret). The key is a free, rate-limited v3 key; anyone who wants
 * it can extract it either way.
 *
 * Resolution order (the first non-empty result wins):
 *   1. `https://raw.githubusercontent.com/Su-borno7/cinelab/main/tmdb.key`
 *      — plain text, one line, cached in memory (6 h TTL)
 *   2. the user's manually configured key (Settings → Explore & tracking)
 *      — fallback when the repository fetch fails or returns something unusable
 *
 * If both fail, the Explore screen shows its usual "bring your own key" state.
 * CINELAB_TMDB_KEY_URL overrides the URL (tests only).
 */
const KEY_RE = /^[A-Za-z0-9._-]{16,256}$/; // v3 keys are 32 hex chars; v4 tokens are JWTs
const TTL_MS = 6 * 60 * 60 * 1000;
const TIMEOUT_MS = 8000;
const fs = require('fs');
const path = require('path');

const DESKTOP_UA =
  'Cinelab/1.0.0 (+https://github.com/Su-borno7/cinelab)';

const TMDB_KEY_URL =
  process.env.CINELAB_TMDB_KEY_URL ||
  'https://raw.githubusercontent.com/Su-borno7/cinelab/main/tmdb.key';

/** The key baked into release installers by CI (resources/tmdb.key), or null. */
let baked; // undefined = not evaluated yet; null = no baked key
function bakedKey() {
  if (baked !== undefined) return baked;
  baked = null;
  try {
    const resPath = process.resourcesPath; // unset under plain node (tests) and in dev runs
    if (resPath) {
      const key = isUsableKey(fs.readFileSync(path.join(resPath, 'tmdb.key'), 'utf8'));
      if (key) baked = key;
    }
  } catch { /* no baked key — fall through */ }
  return baked;
}

let cache = null; // { key, fetchedAt }
let inflight = null;
// Keys TMDB has rejected with HTTP 401 this session — skipped from resolution
// so the manual key (or the other shared source) takes over instead.
const rejectedKeys = new Set();

function isUsableKey(text) {
  const key = String(text || '').trim().split(/\r?\n/)[0].trim();
  return KEY_RE.test(key) ? key : null;
}

/** Fetch the repository key. Returns the key string, or null on any failure. */
async function fetchGithubKey(fetchImpl) {
  const impl = fetchImpl || globalThis.fetch;
  if (typeof impl !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('TMDB key fetch timed out')), TIMEOUT_MS);
  try {
    const res = await impl(TMDB_KEY_URL, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': DESKTOP_UA, Accept: 'text/plain, */*' },
    });
    if (!res.ok) return null;
    const text = await res.text();
    if (String(text || '').length > 4096) return null; // a key file is tiny; anything else is not one
    return isUsableKey(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Repository key, cached for TTL_MS; stale cache kept when a refresh fails. */
async function githubKey({ forceRefresh = false } = {}) {
  if (!forceRefresh && cache && Date.now() - cache.fetchedAt < TTL_MS) return cache.key;
  if (inflight) return inflight;
  inflight = (async () => {
    const key = await fetchGithubKey();
    if (key) {
      cache = { key, fetchedAt: Date.now() };
      return key;
    }
    // keep the stale entry on transient failures so Explore doesn't flap
    return cache ? cache.key : null;
  })().finally(() => { inflight = null; });
  return inflight;
}

/**
 * The effective key: baked-in release key first, repository fetch, then the
 * manual setting. A key TMDB already rejected during this session is skipped
 * so a bad shared key never locks the user out of Explore.
 */
async function resolveKey(state) {
  const usable = (k) => (k && !rejectedKeys.has(k) ? k : null);
  const baked = usable(bakedKey());
  if (baked) return baked;
  const github = usable(await githubKey());
  if (github) return github;
  const manual = String((state && state.getSettings && state.getSettings().tmdbApiKey) || '').trim();
  return usable(manual);
}

/**
 * Mark a key as rejected by TMDB (HTTP 401). Subsequent resolveKey() calls
 * fall through to the next key in line — normally the user's manual setting.
 */
function reportUnauthorized(key) {
  const k = String(key || '').trim();
  if (k) rejectedKeys.add(k);
}

async function hasKey(state) {
  return !!(await resolveKey(state));
}

/** Test hook — drop the in-memory caches and the rejected-key set. */
function invalidateCache() {
  cache = null;
  inflight = null;
  baked = undefined;
  rejectedKeys.clear();
}

module.exports = {
  resolveKey,
  hasKey,
  githubKey,
  bakedKey,
  invalidateCache,
  reportUnauthorized,
  TMDB_KEY_URL,
  _internal: { KEY_RE, isUsableKey },
};
