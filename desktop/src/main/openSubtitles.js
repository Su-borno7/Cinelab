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

/** Episode numbers explicitly named in a filename (S01E02, s1e2, 1x02, E02, “episode 2”) —
 *  used to reject a lone file whose episode contradicts the request. Same rule as
 *  fileNameSeasons: bare numbers are never evidence. */
function fileNameEpisodes(n) {
  const out = [];
  const t = String(n || '').toLowerCase();
  const push = (v) => { const x = Number(v); if (Number.isFinite(x) && x > 0 && !out.includes(x)) out.push(x); };
  for (const m of t.matchAll(/(?:^|[^a-z\d])s0*\d{1,4}[ ._-]*(?:e|x)0*(\d{1,4})(?!\d)/g)) push(m[1]); // s01e02 / s1e2
  for (const m of t.matchAll(/(?:^|[^\d])\d{1,2}x0*(\d{1,4})(?!\d)/g)) push(m[1]);                       // 1x02
  for (const m of t.matchAll(/(?:^|[^a-z\d])e(?:p(?:isode)?)?[ ._-]*0*(\d{1,4})(?!\d)/g)) push(m[1]);     // e02 / ep02 / episode 02
  return out;
}

/** Seasons explicitly named in a filename (S02, 2x03, "season 2") — used to reject
 *  episode-only evidence when the file belongs to a DIFFERENT season. The NxMM arm
 *  caps the season at 2 digits so resolution tags (1920x1080, 1280x720) never count. */
function fileNameSeasons(n) {
  const out = [];
  const t = String(n || '').toLowerCase();
  const push = (v) => { const x = Number(v); if (Number.isFinite(x) && x > 0 && !out.includes(x)) out.push(x); };
  for (const m of t.matchAll(/(?:^|[^a-z])s0*(\d{1,4})(?!\d)/g)) push(m[1]); // token boundary: the "s2024" in "News2024" is a year, not a season
  for (const m of t.matchAll(/(?:^|[^\d])(\d{1,2})x0*\d{1,4}(?!\d)/g)) push(m[1]); // 1x03 / 12x07 only — 1920x1080: no 1–2-digit season preceded by a non-digit
  for (const m of t.matchAll(/season[ ._-]*0*(\d{1,4})(?!\d)/g)) push(m[1]);
  return out;
}

/**
 * Score a subtitle file_name against a requested season/episode.
 * 2 = season+episode match (S01E03, s1e3, 1x03, "season 1 episode 3"), 1 = weak
 * episode-marker match (E03 / Ep 03 / ep03), 0 = no evidence. Never a guess from
 * bare numbers — a bare "3.srt" proves nothing. An explicit season that CONFLICTS
 * with the request voids even the weak match: "show S02 E03.srt" is an episode-3
 * file, but of the wrong season.
 */
function scoreEpisodeFileName(name, season, episode) {
  const n = String(name || '').toLowerCase();
  const s = asPositiveInt(season);
  const e = asPositiveInt(episode);
  if (!e) return 0;
  if (s) {
    const seasons = fileNameSeasons(n);
    if (seasons.length && !seasons.includes(s)) return 0; // file names another season outright
  }
  const eRe = `0*${e}(?!\\d)`;
  if (s) {
    const sePatterns = [
      new RegExp(`s0*${s}[ ._-]*e${eRe}`),         // S01E03, s1e3, S1 E03
      new RegExp(`${s}x${eRe}`),                  // 1x03
      new RegExp(`season[ ._-]*0*${s}[^\\d]{0,12}0*${e}(?!\\d)`), // season 1 ep 3 / season 01 episode 03
    ];
    if (sePatterns.some((re) => re.test(n))) return 2;
  }
  // Weak evidence requires an explicit episode marker — a bare number proves nothing.
  const weak = new RegExp(`(?:^|[^\\d])e(?:p(?:isode)?)?[ ._-]*0*${e}(?!\\d)`);
  return weak.test(n) ? 1 : 0;
}

/**
 * Pick the right file inside a multi-file subtitle result. The search already
 * filtered by season/episode server-side, but a PACK upload carries files for
 * many episodes — blindly taking files[0] shipped the wrong episode. Returns
 * null when nothing in the pack can be matched (except a lone unverifiable
 * file, which the server already scoped) — callers skip the row rather than
 * offer a wrong-episode subtitle.
 */
function pickSubtitleFile(files, { season, episode } = {}) {
  const list = Array.isArray(files) ? files : [];
  const withId = list.filter((f) => f && f.file_id);
  if (!withId.length) return list[0] || null; // nothing downloadable — caller skips
  const e = asPositiveInt(episode);
  const s = asPositiveInt(season);
  if (!e) return withId[0]; // unscoped search (movie) — first downloadable file
  let best = null;
  let bestScore = 0;
  for (const f of withId) {
    const score = scoreEpisodeFileName(f && f.file_name, season, e);
    if (score > bestScore) { bestScore = score; best = f; }
  }
  if (bestScore > 0) return best;
  if (withId.length === 1) {
    // Lone unverifiable file stays (the server already scoped it) — but a lone file
    // whose name PROVES a different season or a different episode is not a fallback,
    // it's a mismatch.
    const seasons = fileNameSeasons(withId[0].file_name);
    if (s && seasons.length && !seasons.includes(s)) return null;
    const episodes = fileNameEpisodes(withId[0].file_name);
    if (e && episodes.length && !episodes.includes(e)) return null;
    return withId[0];
  }
  return null;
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
    const file = pickSubtitleFile(files, { season: s, episode: e });
    if (!file) continue; // no pack file matches the requested episode — never offer the wrong one
    if (!file.file_id) continue; // unverifiable path only yields files with ids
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

module.exports = { search, download, sanitizeLangs, API_BASE, MAX_TEXT_BYTES, pickSubtitleFile, scoreEpisodeFileName, fileNameSeasons, fileNameEpisodes };
