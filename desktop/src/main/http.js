'use strict';
/**
 * Thin HTTP helpers used by the extension/repository system.
 * Uses the global fetch (undici) so it can also run under plain `node --test`.
 *
 * URL policy (shared with repoInput.js): a request is only ever made to an
 * HTTPS URL — or to a loopback HTTP URL for local development — and every
 * redirect hop is re-validated against the same policy, so an HTTPS endpoint
 * can never downgrade a caller onto plain HTTP. Anything else is refused
 * before (or instead of) requesting the disallowed URL.
 */

const DEFAULT_TIMEOUT_MS = 20000;
const MAX_JSON_BYTES = 32 * 1024 * 1024; // 32 MB guard
const MAX_PLUGIN_BYTES = 128 * 1024 * 1024; // .cs3 files are small; guard anyway
const MAX_REDIRECTS = 10;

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

/** Loopback hostnames are the only HTTP destinations ever allowed. */
function isLoopbackHost(host) {
  const h = String(host || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h.endsWith('.localhost');
}

/** HTTPS — or HTTP on loopback for local development/tests. Everything else is refused. */
function isAllowedSecureUrl(value) {
  try {
    const u = new URL(String(value));
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:') return isLoopbackHost(u.hostname);
    return false;
  } catch {
    return false;
  }
}

function blockedUrlError(url) {
  const err = new Error(`Refusing non-HTTPS URL (only HTTPS or loopback HTTP are allowed): ${urlForError(url)}`);
  err.redirectBlocked = true;
  return err;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

async function _readTextWithLimit(res, maxBytes, url) {
  // The size guard must trip WHILE reading, not after buffering the whole
  // response — otherwise a 32 MB cap would still slurp a multi-GB body.
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error(`Response too large from ${urlForError(url)}`);
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* ignore */ }
        throw new Error(`Response too large from ${urlForError(url)}`);
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Fetch + full body read under ONE timeout. Previously the timeout covered only the
 * response headers; a server that sent headers then went silent kept the connection
 * (and the awaiting caller) open forever.
 *
 * Redirects are followed MANUALLY, hop by hop, re-validating every destination
 * against isAllowedSecureUrl() — an HTTPS endpoint that 302s to plain HTTP
 * (or to any non-loopback HTTP URL) is refused before the disallowed URL is
 * ever requested.
 */
async function _fetchFull(url, { timeout = DEFAULT_TIMEOUT_MS, headers = {}, redirect = 'follow', method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeout}ms`)), timeout);
  try {
    let current = String(url);
    for (let hop = 0;; hop += 1) {
      if (!isAllowedSecureUrl(current)) throw blockedUrlError(current);
      const res = await fetch(current, {
        method,
        body,
        signal: controller.signal,
        redirect: 'manual', // validated by hand — see below
        headers: Object.assign({ 'User-Agent': DESKTOP_UA, Accept: '*/*' }, headers),
      });
      const location = res.headers && typeof res.headers.get === 'function' ? res.headers.get('location') : null;
      if (redirect === 'manual' || !REDIRECT_STATUSES.has(res.status) || !location) {
        return { res, controller, timer };
      }
      let next;
      try {
        next = new URL(location, current).toString();
      } catch {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error(`Invalid redirect Location from ${urlForError(current)}`);
      }
      if (!isAllowedSecureUrl(next)) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw blockedUrlError(next);
      }
      if (hop >= MAX_REDIRECTS) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error(`Too many redirects (>${MAX_REDIRECTS}) from ${urlForError(url)}`);
      }
      try { await res.body?.cancel(); } catch { /* ignore */ }
      current = next;
      // 303 (and, pragmatically, 301/302) turn a POST into a GET without a body —
      // mirror browser behavior instead of re-POSTing to the new location.
      if (method !== 'GET' && (res.status === 301 || res.status === 302 || res.status === 303)) {
        method = 'GET';
        body = undefined;
      }
    }
  } catch (err) {
    clearTimeout(timer);
    throw err;
  }
}

async function fetchJson(url, { timeout, headers, maxBytes = MAX_JSON_BYTES } = {}) {
  const wanted = timeout || DEFAULT_TIMEOUT_MS;
  const { res, timer } = await _fetchFull(url, { timeout: wanted, headers });
  let text;
  try {
    text = await _readTextWithLimit(res, maxBytes, url);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    // HTTP errors are errors even when the body isn't JSON — a plain-text 404
    // must surface as "HTTP 404" (with .status set), never as a network failure.
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text ? text.slice(0, 500) : null; }
    const err = new Error(`HTTP ${res.status} for ${urlForError(url)}`);
    err.status = res.status;
    err.body = body;
    err.headers = res.headers;
    throw err;
  }
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    throw new Error(`Invalid JSON from ${urlForError(url)}: ${err.message}`);
  }
  return data;
}

async function fetchBuffer(url, { timeout, headers, maxBytes = MAX_PLUGIN_BYTES } = {}) {
  const wanted = timeout || 120000;
  const { res, timer } = await _fetchFull(url, { timeout: wanted, headers });
  if (!res.ok) {
    clearTimeout(timer);
    const err = new Error(`HTTP ${res.status} for ${urlForError(url)}`);
    err.status = res.status;
    err.headers = res.headers;
    throw err;
  }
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
  const wanted = timeout || DEFAULT_TIMEOUT_MS;
  const { res, timer } = await _fetchFull(url, {
    timeout: wanted,
    method: 'POST',
    body: JSON.stringify(body),
    headers: Object.assign({ Accept: 'application/json', 'Content-Type': 'application/json' }, headers),
  });
  let text;
  try {
    text = await _readTextWithLimit(res, MAX_JSON_BYTES, url);
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok && !acceptedStatuses.includes(res.status)) {
    // Status before JSON, same contract as fetchJson — a plain-text (or empty)
    // error body must still surface as "HTTP <status>" with .status set.
    let body = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = text ? text.slice(0, 500) : null; }
    const err = new Error(`HTTP ${res.status} for ${urlForError(url)}`);
    err.status = res.status;
    err.body = body;
    err.headers = res.headers;
    throw err;
  }
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch (err) {
    throw new Error(`Invalid JSON from ${urlForError(url)}: ${err.message}`);
  }
  return { status: res.status, data, headers: res.headers };
}

module.exports = { fetchJson, postJson, fetchBuffer, normalizeRepoUrl, DESKTOP_UA, urlForError, isLoopbackHost, isAllowedSecureUrl, MAX_JSON_BYTES, MAX_PLUGIN_BYTES, MAX_REDIRECTS };
