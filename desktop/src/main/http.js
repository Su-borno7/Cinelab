'use strict';
/**
 * Thin HTTP helpers used by the extension/repository system.
 * Uses the global fetch (undici) so it can also run under plain `node --test`.
 */

const DEFAULT_TIMEOUT_MS = 20000;
const MAX_JSON_BYTES = 32 * 1024 * 1024; // 32 MB guard
const MAX_PLUGIN_BYTES = 128 * 1024 * 1024; // .cs3 files are small; guard anyway

const DESKTOP_UA =
  'Cinelab/1.0.0 (+https://github.com/Su-borno7/Cinelab)';

/** Error text that names the URL with its query stripped — a query string may carry
 *  API keys (TMDB api_key=…), and error text reaches logs and renderer toasts. */
function urlForError(url) {
  try {
    const u = new URL(String(url));
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(url).split('?')[0];
  }
}

/**
 * Fetch + full body read under ONE timeout. Previously the timeout covered only the
 * response headers; a server that sent headers then went silent kept the connection
 * (and the awaiting caller) open forever.
 */
async function _fetchFull(url, { timeout = DEFAULT_TIMEOUT_MS, headers = {}, redirect = 'follow' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeout}ms`)), timeout);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect,
      headers: Object.assign({ 'User-Agent': DESKTOP_UA, Accept: '*/*' }, headers),
    });
    return { res, controller, timer };
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchJson(url, { timeout, headers } = {}) {
  const wanted = timeout || DEFAULT_TIMEOUT_MS;
  const { res, timer } = await _fetchFull(url, { timeout: wanted, headers });
  let text;
  try {
    text = await res.text();
  } finally {
    clearTimeout(timer);
  }
  if (text.length > MAX_JSON_BYTES) throw new Error(`Response too large from ${urlForError(url)}`);
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    throw new Error(`Invalid JSON from ${urlForError(url)}: ${err.message}`);
  }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} for ${urlForError(url)}`);
    err.status = res.status;
    err.body = data;
    err.headers = res.headers;
    throw err;
  }
  return data;
}

async function fetchBuffer(url, { timeout, headers, maxBytes = MAX_PLUGIN_BYTES } = {}) {
  const wanted = timeout || 120000;
  const { res, timer } = await _fetchFull(url, { timeout: wanted, headers });
  if (!res.ok) { clearTimeout(timer); throw new Error(`HTTP ${res.status} for ${urlForError(url)}`); }
  const chunks = [];
  let total = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error(`Response too large from ${urlForError(url)}`);
      chunks.push(Buffer.from(value));
    }
  } finally {
    clearTimeout(timer);
  }
  return Buffer.concat(chunks);
}

/** Repo URL coercion (mirrors the Android app's parseRepoUrl). */
function normalizeRepoUrl(input) {
  const fixed = String(input || '').trim();
  if (!fixed) return null;
  if (/^https?:\/\//i.test(fixed)) return fixed;
  const shortcut = fixed.replace(/^(cloudstreamrepo:\/\/|https:\/\/cs\.repo\/\\?\??)/i, '');
  if (shortcut !== fixed) {
    if (/^https?:\/\//i.test(shortcut)) return shortcut;
    return 'https://' + shortcut.replace(/^\/+/, '');
  }
  return 'https://' + fixed.replace(/^\/+/, '');
}

/** POST a JSON body, parse the JSON response. Used by AniList/AnimeSkip/Trakt GraphQL & OAuth endpoints. */
async function postJson(url, body, { timeout, headers = {}, acceptedStatuses = [] } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeout || DEFAULT_TIMEOUT_MS}ms`)), timeout || DEFAULT_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      redirect: 'follow',
      headers: Object.assign({ 'User-Agent': DESKTOP_UA, Accept: 'application/json', 'Content-Type': 'application/json' }, headers),
      body: JSON.stringify(body),
    });
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
  let text;
  try {
    text = await res.text();
  } finally {
    clearTimeout(timer);
  }
  if (text.length > MAX_JSON_BYTES) throw new Error(`Response too large from ${urlForError(url)}`);
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    throw new Error(`Invalid JSON from ${urlForError(url)}: ${err.message}`);
  }
  if (!res.ok && !acceptedStatuses.includes(res.status)) {
    const err = new Error(`HTTP ${res.status} for ${urlForError(url)}`);
    err.status = res.status;
    err.body = data;
    err.headers = res.headers;
    throw err;
  }
  return { status: res.status, data, headers: res.headers };
}

module.exports = { fetchJson, postJson, fetchBuffer, normalizeRepoUrl, DESKTOP_UA, urlForError };
