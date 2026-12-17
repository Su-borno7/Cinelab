'use strict';
/**
 * Cinelab — OpenSubtitles.com REST client (main process only).
 *
 * Free API key from https://www.opensubtitles.com/en/consumers — stored as a
 * sensitive setting (SENSITIVE_SETTING_KEYS), never sent to the renderer.
 * Search and download happen here so the renderer never holds the key nor
 * deals with CORS/quota details. The download endpoint consumes the account's
 * daily download quota; errors carry the API's own message.
 *
 * All network access is injectable (fetchImpl) for tests.
 */
const API_BASE = 'https://api.opensubtitles.com/api/v1';
const TIMEOUT_MS = 12_000;
const MAX_TEXT_BYTES = 5 * 1024 * 1024; // subtitles are tiny; anything bigger is not a subtitle
const MAX_RESULTS = 30;

function sanitizeLangs(v) {
  // Keep only well-formed ISO-ish codes (2–3 letters, optional -xx region), dedupe, cap at 4.
  const parts = String(v || 'en').toLowerCase().split(',');
  const out = [];
  for (const raw of parts) {
    const s = raw.trim().replace(/[^a-z-]/g, '');
    if (!/^[a-z]{2,3}(-[a-z]{2})?$/.test(s)) continue;
    if (!out.includes(s)) out.push(s);
    if (out.length >= 4) break;
  }
  return out.join(',') || 'en';
}

function asPositiveInt(v) {
  const n = Number.parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function friendlyHttpError(status, apiMessage) {
  const msg = apiMessage ? String(apiMessage).trim() : '';
  if (status === 401 || status === 403) return 'OpenSubtitles rejected the API key — check it in Settings → Explore & tracking.';
  if (status === 406) return msg ? `OpenSubtitles quota reached: ${msg}` : 'OpenSubtitles download quota reached for your account.';
  if (status === 429) return 'OpenSubtitles rate limit hit — try again in a minute.';
  if (status >= 500) return 'OpenSubtitles is having a moment — try again shortly.';
  return msg ? `OpenSubtitles: ${msg} (HTTP ${status})` : `OpenSubtitles returned HTTP ${status}`;
}

async function apiFetch(url, { fetchImpl, timeoutMs, ...init } = {}) {
  const f = fetchImpl || globalThis.fetch;
  const res = await f(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs || TIMEOUT_MS),
  });
  return res;
}

async function readJson(res) {
  try { return await res.json(); } catch { return null; }
}

/** Read a response body as text with a hard byte cap. Returns null when it exceeds. */
async function readTextCapped(res, maxBytes) {
  // Stream with an in-flight cap when the body is a readable stream (production
  // fetch) — the cheap arrayBuffer() path buffers without limit first.
  const body = res && res.body;
  if (body && typeof body.getReader === 'function') {
    try {
      const reader = body.getReader();
      const chunks = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { try { await reader.cancel(); } catch { /* ignore */ } return null; }
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks).toString('utf8');
    } catch {
      return null;
    }
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) return null;
  return buf.toString('utf8');
}

/**
 * Search subtitles. Returns { status: 'ok', total, results: [...] }.
 * results[]: { id, lang, release, fileId, fileName, downloads, rating, hearingImpaired, uploader }
 * Throws Error with a user-facing message on failure.
 */
async function search({ apiKey, query, season, episode, year, languages, fetchImpl, userAgent } = {}) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('No OpenSubtitles API key set — add one in Settings → Explore & tracking.');
  const q = String(query || '').trim();
  if (q.length < 2) throw new Error('Enter a title to search for.');

  const params = new URLSearchParams();
  params.set('query', q.slice(0, 100));
  params.set('languages', sanitizeLangs(languages));
  params.set('order_by', 'download_count');
  params.set('order_direction', 'desc');
  const s = asPositiveInt(season);
  const e = asPositiveInt(episode);
  const y = asPositiveInt(year);
  if (s) params.set('season_number', String(s));
  if (e) params.set('episode_number', String(e));
  if (y && y > 1900 && y < 2200) params.set('year', String(y));

  const res = await apiFetch(`${API_BASE}/subtitles?${params.toString()}`, {
    fetchImpl,
    headers: {
      'Api-Key': key,
      'User-Agent': userAgent || 'Cinelab Desktop',
      Accept: 'application/json',
    },
  });
  const body = await readJson(res);
  if (!res.ok) {
    const apiMessage = body && (body.message || (body.errors && JSON.stringify(body.errors)));
    throw new Error(friendlyHttpError(res.status, apiMessage));
  }
  const rows = (body && Array.isArray(body.data) ? body.data : []);
  const results = [];
  for (const row of rows) {
    const a = (row && row.attributes) || {};
    const files = Array.isArray(a.files) ? a.files : [];
    const file = files.find((f) => f && f.file_id) || files[0];
    if (!file) continue; // nothing to download
    results.push({
      id: file.file_id,
      lang: String(a.language || '').toLowerCase(),
      release: String(a.release || file.file_name || 'Subtitle').trim().slice(0, 200),
      fileId: file.file_id,
      fileName: String(file.file_name || `${a.release || 'subtitle'}.srt`).slice(0, 200),
      downloads: Number(a.download_count || 0) | 0,
      rating: Number(a.ratings || 0),
      hearingImpaired: !!a.hearing_impaired,
      uploader: a.uploader && a.uploader.name ? String(a.uploader.name).slice(0, 80) : null,
    });
    if (results.length >= MAX_RESULTS) break;
  }
  return { status: 'ok', total: Number((body && body.total_count) || results.length) | 0, results };
}

/**
 * Download a subtitle file by OpenSubtitles file_id. The API hands out a
 * temporary link; we fetch the text (byte-capped) and return it.
 * Throws Error with a user-facing message on failure.
 */
async function download({ apiKey, fileId, fetchImpl, userAgent } = {}) {
  const key = String(apiKey || '').trim();
  if (!key) throw new Error('No OpenSubtitles API key set — add one in Settings → Explore & tracking.');
  const id = asPositiveInt(fileId);
  if (!id) throw new Error('Invalid subtitle file id.');

  const metaRes = await apiFetch(`${API_BASE}/download`, {
    fetchImpl,
    method: 'POST',
    headers: {
      'Api-Key': key,
      'User-Agent': userAgent || 'Cinelab Desktop',
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ file_id: id, sub_format: 'srt' }),
  });
  const meta = await readJson(metaRes);
  if (!metaRes.ok) {
    const apiMessage = meta && (meta.message || (meta.errors && JSON.stringify(meta.errors)));
    throw new Error(friendlyHttpError(metaRes.status, apiMessage));
  }
  const link = meta && typeof meta.link === 'string' ? meta.link : null;
  if (!link) throw new Error('OpenSubtitles did not return a download link.');

  const fileRes = await apiFetch(link, {
    fetchImpl,
    headers: { 'User-Agent': userAgent || 'Cinelab Desktop' },
  });
  if (!fileRes.ok) throw new Error(`Could not fetch the subtitle file (HTTP ${fileRes.status}).`);
  const text = await readTextCapped(fileRes, MAX_TEXT_BYTES);
  if (text == null) throw new Error('Subtitle file is too large — refusing to load it.');
  const fileName = String((meta && meta.file_name) || `subtitle-${id}.srt`).slice(0, 200);
  return { status: 'ok', fileName, text };
}

module.exports = { search, download, sanitizeLangs, API_BASE, MAX_TEXT_BYTES };
