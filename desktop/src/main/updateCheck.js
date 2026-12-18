'use strict';
/**
 * Cinelab — desktop update check (port of the Android updater's semantics).
 *
 * Source of truth for releases:
 *   GET https://api.github.com/repos/Su-borno7/Cinelab/releases?per_page=30
 * (paged up to MAX_PAGES pages deep when page 1 holds no qualifying desktop
 * release — android-v* releases can occupy the first pages)
 * Only non-draft, non-prerelease releases tagged `desktop-v*` with a platform
 * installer asset qualify (win32→.exe, macOS→.dmg, linux→.AppImage).
 *
 * Behaviour contract (see docs/FEATURES.md):
 *  - A 10s AbortSignal timeout is attached to every fetch, before anything else.
 *  - ETag/If-None-Match is cached in `<userData>/update-check.json` — never in
 *    settings.json. A corrupt cache is moved aside as .corrupt-<ts> and reused as empty.
 *    Only a baseline recorded as found on page 1 is ever revalidated with page 1's
 *    ETag — a release found on a later page is cached WITHOUT an ETag and always
 *    re-fetched, because page 1's ETag says nothing about pages 2+.
 *  - The ≥1h throttle applies to automatic (background) checks only, and advances
 *    ONLY when GitHub answered (any HTTP response, including 304s and rate-limit
 *    bodies). Network-level failures do not advance it. Manual checks always hit
 *    the network — a user asking right now must not be told "checked recently".
 *  - Auto checks are quiet for 304 (no changes), non-array bodies (rate limits)
 *    and network errors. Manual checks surface the exact outcome, error text included.
 *  - Skipping a version is remembered in the same cache file and silences auto
 *    checks for exactly that version.
 */
const fs = require('fs');
const path = require('path');
const { compareVersions } = require('./version');

const ENDPOINT = 'https://api.github.com/repos/Su-borno7/Cinelab/releases?per_page=30';
const MAX_PAGES = 5; // desktop releases are a small fraction of the repo's releases — page far enough to find them
const TIMEOUT_MS = 10_000;
const THROTTLE_MS = 60 * 60 * 1000; // automatic (background) checks only — manual checks always reach the network
const TAG_PREFIX = 'desktop-v';

function platformExt(platform) {
  if (platform === 'win32') return '.exe';
  if (platform === 'darwin') return '.dmg';
  return '.AppImage'; // linux + anything else electron-builder targets here
}

function cacheFile(userDataDir) {
  return path.join(userDataDir, 'update-check.json');
}

function readCache(file) {
  let raw = null;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* keep whatever is there */ }
      console.warn('[update-check] unreadable cache moved aside:', err.message || err);
    }
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    try { fs.renameSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* keep whatever is there */ }
    console.warn('[update-check] corrupt cache moved aside:', err.message || err);
    return {};
  }
}

function writeCache(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

/** Newest qualifying desktop release for the platform, or null. */
function latestDesktopRelease(releases, platform) {
  if (!Array.isArray(releases)) return null;
  const ext = platformExt(platform);
  const usable = [];
  for (const r of releases) {
    if (!r || typeof r !== 'object') continue;
    if (r.draft || r.prerelease) continue;
    if (typeof r.tag_name !== 'string' || !r.tag_name.startsWith(TAG_PREFIX)) continue;
    const version = r.tag_name.slice(TAG_PREFIX.length);
    if (!version) continue;
    usable.push({ version, url: typeof r.html_url === 'string' ? r.html_url : 'https://github.com/Su-borno7/Cinelab/releases', assets: Array.isArray(r.assets) ? r.assets : [] });
  }
  usable.sort((a, b) => compareVersions(b.version, a.version));
  for (const candidate of usable) {
    const asset = candidate.assets.find((a) => a && typeof a.name === 'string' && a.name.endsWith(ext));
    if (asset) return { version: candidate.version, url: candidate.url };
  }
  return null;
}

function evaluate(latest, currentVersion, skippedVersion, auto) {
  if (!latest) return null;
  if (compareVersions(latest.version, currentVersion) <= 0) {
    return { status: 'current', current: currentVersion, latest: latest.version };
  }
  const isSkipped = !!skippedVersion && skippedVersion === latest.version;
  if (isSkipped && auto) {
    return { status: 'skipped', version: latest.version, url: latest.url, current: currentVersion };
  }
  return {
    status: 'update-available',
    version: latest.version,
    url: latest.url,
    current: currentVersion,
    latest: latest.version,
    skipped: isSkipped,
  };
}

/**
 * Run the check. Returns one of:
 *   { status: 'current', current, latest }
 *   { status: 'update-available', version, url, current, latest, skipped }
 *   { status: 'skipped', version, url, current }      (auto mode only)
 *   { status: 'throttled', retryAt, lastResult }      (caller decides how to show it)
 *   { status: 'unknown', message }                    (304 without a cached baseline)
 *   { status: 'error', message }
 * Never throws.
 */
async function checkForUpdates(options = {}) {
  const {
    userDataDir,
    currentVersion,
    platform = process.platform,
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    now = () => Date.now(),
    auto = false,
  } = options;
  if (!userDataDir || typeof userDataDir !== 'string') {
    return { status: 'error', message: 'userDataDir is required' };
  }
  if (!fetchImpl) return { status: 'error', message: 'fetch is unavailable in this environment' };

  const file = cacheFile(userDataDir);
  const cache = readCache(file);
  const lastCheckAt = typeof cache.lastCheckAt === 'number' ? cache.lastCheckAt : 0;
  const skippedVersion = typeof cache.skippedVersion === 'string' ? cache.skippedVersion : '';

  // Throttle — automatic checks only; never touches the network and never advances lastCheckAt.
  // Manual checks (auto = false) always reach GitHub; the ETag cache keeps it cheap.
  if (auto && lastCheckAt && now() - lastCheckAt < THROTTLE_MS) {
    return { status: 'throttled', retryAt: lastCheckAt + THROTTLE_MS, lastResult: cache.lastResult || null };
  }

  // Page-1's ETag only validates a baseline that was itself found on page 1.
  // A later-page baseline (or a legacy cache with no page info) must revalidation-fetch.
  const baselinePage = Number.isInteger(cache.lastResultPage) ? cache.lastResultPage : (cache.lastResult ? null : 1);
  const revalidatable = !!cache.etag && (baselinePage === 1);
  let res;
  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Cinelab-Desktop',
    };
    if (revalidatable) headers['If-None-Match'] = String(cache.etag);
    res = await fetchImpl(ENDPOINT, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    // Network-level failure — check is NOT considered complete; throttle unchanged.
    const message = (err && err.name === 'TimeoutError')
      ? `timed out after ${TIMEOUT_MS / 1000}s`
      : String((err && err.message) || err);
    return { status: 'error', message: `Couldn't reach GitHub (${message})` };
  }

  const etagHeader = res.headers && typeof res.headers.get === 'function' ? res.headers.get('etag') : null;
  const checkedAt = now();
  const advance = (extra = {}) => {
    try {
      writeCache(file, {
        ...cache,
        ...extra,
        lastCheckAt: checkedAt, // only after GitHub answered
      });
    } catch (err) {
      console.warn('[update-check] could not persist cache:', err.message || err);
    }
  };

  if (res.status === 304) {
    // Defensive: only a page-1 baseline is ever revalidated with page 1's ETag. A
    // later-page baseline must not masquerade as validated by a 304 (belt and braces).
    if (Number.isInteger(cache.lastResultPage) && cache.lastResultPage !== 1) {
      return { status: 'unknown', message: 'GitHub reported no changes (304) but the cached release was found on a later page — cannot revalidate it.' };
    }
    const last = cache.lastResult;
    if (last && typeof last.version === 'string') {
      // 304 with a valid cached baseline — the conditional request round-trip succeeded.
      advance({ etag: cache.etag });
      return evaluate(last, currentVersion, skippedVersion, auto);
    }
    // 304 with no baseline is not a valid answer — leave the throttle alone.
    return { status: 'unknown', message: 'GitHub reported no changes (304) but there is no cached release baseline yet.' };
  }

  if (!res.ok) {
    // An answered-but-failed check (5xx, rate limit, …) must NOT advance the
    // 1h throttle — one transient failure must not mute update checks for an hour.
    return { status: 'error', message: `GitHub returned HTTP ${res.status}` };
  }

  let releases;
  try {
    releases = await res.json();
  } catch (err) {
    return { status: 'error', message: 'GitHub returned a non-JSON response' };
  }

  if (!Array.isArray(releases)) {
    // API error payload (rate limit, abuse detection, …): not a valid release
    // listing — the throttle must not advance.
    const detail = releases && typeof releases.message === 'string' ? ` (${releases.message})` : '';
    return { status: 'error', message: `GitHub returned an unexpected response — likely rate-limited${detail}` };
  }

  let latest = latestDesktopRelease(releases, platform);
  let foundPage = latest ? 1 : 0;
  // Page 1 can be a full page of non-desktop releases with the latest desktop
  // build sitting on page 2+. Only then — never for cheap checks — keep paging
  // (no If-None-Match on follow-up pages; a failure there degrades to page 1
  // results instead of failing the whole check).
  const plainHeaders = { Accept: 'application/vnd.github+json', 'User-Agent': 'Cinelab-Desktop' };
  for (let page = 2; !latest && releases.length >= 30 && page <= MAX_PAGES; page += 1) {
    let pageRes = null;
    try {
      pageRes = await fetchImpl(`${ENDPOINT}&page=${page}`, { headers: plainHeaders, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (err) {
      console.warn(`[update-check] releases page ${page} unreachable:`, (err && err.message) || err);
      break;
    }
    if (!pageRes || !pageRes.ok) break;
    let pageReleases = null;
    try { pageReleases = await pageRes.json(); } catch { pageReleases = null; }
    if (!Array.isArray(pageReleases) || !pageReleases.length) break;
    releases = releases.concat(pageReleases);
    latest = latestDesktopRelease(releases, platform);
    if (latest) { foundPage = page; break; }
    if (pageReleases.length < 30) break; // last page
  }

  // A fully-valid listing with no matching desktop release CLEARS the cached
  // baseline (and its ETag) — otherwise a later 304 would re-evaluate a stale
  // release that no longer ships an installer.
  if (latest) {
    const baseline = { version: latest.version, url: latest.url };
    if (foundPage === 1) {
      advance({ etag: etagHeader || cache.etag, lastResult: baseline, lastResultPage: 1 });
    } else {
      // A later-page baseline cannot be validated by page 1's ETag — never store it.
      advance({ etag: null, lastResult: baseline, lastResultPage: foundPage });
    }
  } else {
    advance({ etag: null, lastResult: null, lastResultPage: null });
    return { status: 'error', message: 'No desktop releases with an installer for this platform found' };
  }
  return evaluate(latest, currentVersion, skippedVersion, auto);
}

/** Remember a skipped version (bare semver, e.g. "1.0.10"). */
function setSkipped(userDataDir, version) {
  const file = cacheFile(userDataDir);
  const cache = readCache(file);
  const bare = String(version || '').replace(/^desktop-v/i, '');
  try {
    writeCache(file, { ...cache, skippedVersion: bare });
    return true;
  } catch (err) {
    console.warn('[update-check] could not persist skipped version:', err.message || err);
    return false;
  }
}

module.exports = {
  checkForUpdates,
  setSkipped,
  latestDesktopRelease,
  platformExt,
  readCache,
  THROTTLE_MS,
  TIMEOUT_MS,
  ENDPOINT,
};
