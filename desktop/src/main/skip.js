'use strict';
/**
 * Intro / outro / recap skip segments — desktop port of the design in
 * akashdh11's Cinelab (lib/features/skip), re-implemented against the
 * public HTTP APIs; no upstream code is copied.
 *
 * Two crowdsourced sources, both opt-in and both treated as "best effort":
 *  - IntroDB (https://api.introdb.app) — needs an IMDb id; resolved via the
 *    user's TMDB key when one is configured. No key of its own.
 *  - AniSkip (https://api.anime-skip.com) — needs an AniList id (resolved
 *    via the public AniList GraphQL API, no key) plus a client id supplied
 *    by the user in Settings (optional).
 *
 * AniSkip *replaces* IntroDB's answer when it has one — it is
 * title-specific where IntroDB is crowd-averaged.
 *
 * Every failure path resolves to an empty list: a missing segment is a
 * missing convenience, never a reason to disturb playback. Both caches are
 * LRU-capped with a 1-hour TTL and genuine "no data" results are cached too,
 * so an all-day binge does not hammer the APIs — but transient failures
 * (IntroDB 429, AniList/network errors) are NEVER cached, so the next visit
 * retries instead of serving a poisoned empty answer.
 */
const { fetchJson, postJson } = require('./http');
const { LruCache } = require('./cache');
const tmdb = require('./tmdb');

const INTRODB_URL = 'https://api.introdb.app/segments';
const ANILIST_URL = 'https://graphql.anilist.co';
const ANISKIP_URL = 'https://api.anime-skip.com/graphql';
const ANISKIP_V2_URL = 'https://api.aniskip.com/v2/skip-times';
const CACHE_TTL_MS = 60 * 60 * 1000;
const ANILIST_TTL_MS = 24 * 60 * 60 * 1000;

const cache = new LruCache(500);
const anilistCache = new LruCache(500);

// Global IntroDB rate-limit cooldown (429 → Retry-After, capped at 5 minutes).
let introDbRateLimitedUntil = 0;

const TYPE = { INTRO: 'intro', OUTRO: 'outro', RECAP: 'recap' };

/**
 * Filter / repair / sort raw segments before they reach the player.
 * Port of the semantics: swap backwards pairs, clamp negatives to 0, clamp
 * to a known duration, drop <1s segments, drop unknown types, sort by start.
 */
function sanitizeSegments(raw, durationSec) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const seg of raw) {
    if (!seg) continue;
    let start = Number(seg.start);
    let end = Number(seg.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (start > end) { const t = start; start = end; end = t; }
    if (start < 0) start = 0;
    if (durationSec != null && Number.isFinite(durationSec) && durationSec > 0) {
      if (start >= durationSec) continue; // entirely past EOF
      if (end > durationSec) end = durationSec;
    }
    if (end - start < 1.0) continue;
    const type = seg.type;
    if (type !== TYPE.INTRO && type !== TYPE.OUTRO && type !== TYPE.RECAP) continue;
    out.push({ start, end, type });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

function parseRetryAfterSeconds(headerValue) {
  const s = String(headerValue == null ? '' : headerValue).trim();
  if (!s) return 60;
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) return 60;
  return Math.min(Math.floor(n), 300);
}

/** IntroDB: segments for an IMDb id + season + episode. [] on any failure. */
async function introDbSegments({ imdbId, season, episode, durationSec }) {
  if (!imdbId) return [];
  const seasonN = Number.isFinite(+season) && +season > 0 ? Math.floor(+season) : 1;
  const episodeN = Number.isFinite(+episode) && +episode > 0 ? Math.floor(+episode) : 1;
  const key = `introdb:${imdbId}:${seasonN}:${episodeN}`;
  const cached = cache.get(key);
  if (cached) return cached;

  if (Date.now() < introDbRateLimitedUntil) return [];

  const url = new URL(INTRODB_URL);
  url.searchParams.set('imdb_id', String(imdbId));
  url.searchParams.set('season', String(seasonN));
  url.searchParams.set('episode', String(episodeN));

  let segments = [];
  let cacheable = true; // 429 means "asked again later" — never poison the cache with it
  try {
    const data = await fetchJson(url.toString(), { headers: { Accept: 'application/json' } });
    if (data && typeof data === 'object') {
      const raw = [];
      for (const [k, type] of [['intro', TYPE.INTRO], ['recap', TYPE.RECAP], ['outro', TYPE.OUTRO]]) {
        const s = data[k];
        if (s && typeof s === 'object' && Number.isFinite(+s.start_sec) && Number.isFinite(+s.end_sec)) {
          raw.push({ start: +s.start_sec, end: +s.end_sec, type });
        }
      }
      segments = sanitizeSegments(raw, durationSec);
    }
  } catch (err) {
    if (err.status === 429) {
      const retry = parseRetryAfterSeconds(err.headers?.get?.('retry-after'));
      introDbRateLimitedUntil = Date.now() + retry * 1000;
      cacheable = false;
    }
    // 404 / network / malformed — treat as "no data", never throw.
    segments = [];
  }
  if (!cacheable) return segments;
  return cache.set(key, segments, CACHE_TTL_MS);
}

/**
 * Resolve the AniList media entry for a title: { id, idMal } or null.
 * idMal feeds the keyless AniSkip v2 endpoint; id feeds the legacy client-id
 * GraphQL path. A query that succeeds with no match is cached as null (a
 * legitimate negative); a query that FAILS is returned uncached (transient).
 */
async function anilistMediaForTitle(title) {
  const q = String(title || '').trim();
  if (!q) return null;
  const key = `anilist:${q.toLowerCase()}`;
  const cached = anilistCache.get(key);
  if (cached !== undefined) return cached;

  let media = null;
  try {
    const { data } = await postJson(ANILIST_URL, {
      query: `query ($search: String) {
        Page(perPage: 1) {
          media(search: $search, type: ANIME, sort: SEARCH_MATCH, isAdult: false) {
            id
            idMal
          }
        }
      }`,
      variables: { search: q },
    });
    const m = data?.data?.Page?.media?.[0];
    const id = Number(m?.id);
    const idMal = Number(m?.idMal);
    media = Number.isFinite(id) && id > 0 ? { id, idMal: Number.isFinite(idMal) && idMal > 0 ? idMal : null } : null;
  } catch {
    return null; // transient failure — not cached, so the next visit retries
  }
  return anilistCache.set(key, media, ANILIST_TTL_MS);
}

/** Resolve an AniList media id for a title. null on any failure. */
async function anilistIdForTitle(title) {
  const media = await anilistMediaForTitle(title);
  return media ? media.id : null;
}

const ANISKIP_SKIPPABLE = new Set([
  'intro', 'new intro', 'credits', 'new credits', 'ending',
  'mixed intro', 'mixed credits', 'preview', 'recap', 'transition',
]);

function mapAniSkipType(typeName) {
  const n = String(typeName || '').toLowerCase();
  if (n.includes('credits') || n.includes('ending') || n.includes('outro')) return TYPE.OUTRO;
  if (n.includes('preview') || n.includes('recap')) return TYPE.RECAP;
  if (n.includes('transition')) return null; // crowdsourced noise — dropped
  return TYPE.INTRO;
}

/** AniSkip: timestamps for an AniList id + episode number. [] on any failure. */
async function aniSkipSegments({ anilistId, episode, durationSec, clientId }) {
  if (!anilistId) return [];
  const id = String(clientId || '').trim();
  if (!id) return []; // AnimeSkip asks clients to identify themselves; without one we stay out.
  const episodeN = Number.isFinite(+episode) && +episode > 0 ? Math.floor(+episode) : 1;
  const key = `aniskip:${anilistId}:${episodeN}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const headers = { 'X-Client-ID': id, Accept: 'application/json' };
  const gql = (query) => postJson(ANISKIP_URL, { query }, { headers });

  let segments = [];
  const noData = (message) => { const err = new Error(message); err.noData = true; return err; };
  // Interpolated into GraphQL source: strip everything but a conservative id charset.
  const safeAnilistId = String(anilistId).replace(/[^0-9A-Za-z_-]/g, '');
  if (!safeAnilistId) return [];
  try {
    // STEP 1 — internal show id from the external (ANILIST) id
    const showRes = await gql(`query { findShowsByExternalId(service: ANILIST, serviceId: "${safeAnilistId}") { id } }`);
    const shows = showRes?.data?.data?.findShowsByExternalId;
    if (!Array.isArray(shows) || !shows.length) throw noData('no show');
    const showId = String(shows[0].id).replace(/[^0-9A-Za-z_-]/g, '');
    if (!showId) throw noData('unusable show id');

    // STEP 2 — episode id from show id
    const epRes = await gql(`query { findEpisodesByShowId(showId: "${showId}") { id number } }`);
    const episodes = epRes?.data?.data?.findEpisodesByShowId;
    if (!Array.isArray(episodes) || !episodes.length) throw noData('no episodes');
    const target = episodes.find((ep) => String(ep.number) === String(episodeN));
    if (!target) throw noData('episode not found');

    // STEP 3 — timestamps for the episode
    const episodeId = String(target.id).replace(/[^0-9A-Za-z_-]/g, '');
    if (!episodeId) throw noData('unusable episode id');
    const tsRes = await gql(`query { findTimestampsByEpisodeId(episodeId: "${episodeId}") { at type { name } } }`);
    const timestamps = tsRes?.data?.data?.findTimestampsByEpisodeId;
    if (!Array.isArray(timestamps) || !timestamps.length) throw noData('no timestamps');

    timestamps.sort((a, b) => Number(a.at) - Number(b.at));
    const raw = [];
    for (let i = 0; i < timestamps.length; i++) {
      const current = timestamps[i];
      const typeName = String(current?.type?.name || '').toLowerCase();
      if (!ANISKIP_SKIPPABLE.has(typeName)) continue;
      const type = mapAniSkipType(typeName);
      if (!type) continue;
      const start = Number(current.at);
      let end = start + 85; // AnimeSkip's crowd default when no next timestamp exists
      if (i + 1 < timestamps.length) end = Number(timestamps[i + 1].at);
      else if (Number.isFinite(durationSec) && durationSec > 0) end = durationSec;
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      raw.push({ start, end, type });
    }
    segments = sanitizeSegments(raw, durationSec);
  } catch (err) {
    segments = [];
    if (!err || err.noData !== true) return []; // transient failure — do not poison the cache
  }
  return cache.set(key, segments, CACHE_TTL_MS);
}

/**
 * AniSkip v2 (keyless) — skip-times for a MyAnimeList id + episode.
 * Returns [] on any failure; "no results" is cached, transient errors are not.
 */
async function aniSkipV2Segments({ malId, episode, durationSec }) {
  const mal = Number(malId);
  if (!Number.isFinite(mal) || mal <= 0) return [];
  const episodeN = Number.isFinite(+episode) && +episode > 0 ? Math.floor(+episode) : 1;
  const key = `aniskipv2:${mal}:${episodeN}`;
  const cached = cache.get(key);
  if (cached) return cached;

  let segments = [];
  try {
    const url = new URL(`${ANISKIP_V2_URL}/${mal}/${episodeN}`);
    for (const t of ['op', 'ed', 'recap']) url.searchParams.append('types[]', t);
    const data = await fetchJson(url.toString(), { headers: { Accept: 'application/json' } });
    const results = data && Array.isArray(data.results) ? data.results : [];
    const raw = [];
    for (const r of results) {
      const typeName = String(r?.skipType || '').toLowerCase();
      const type = typeName === 'op' ? TYPE.INTRO : typeName === 'ed' ? TYPE.OUTRO : typeName === 'recap' ? TYPE.RECAP : null;
      if (!type) continue;
      const start = Number(r?.interval?.startTime);
      const end = Number(r?.interval?.endTime);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      raw.push({ start, end, type });
    }
    segments = sanitizeSegments(raw, durationSec);
  } catch {
    return []; // transient (network / 429 / 5xx) — retry next time, never cache
  }
  return cache.set(key, segments, CACHE_TTL_MS);
}

/**
 * Segments for the episode being played. Returns [] unless the user enabled
 * skip integration in Settings. AniSkip (title-specific) replaces IntroDB
 * (crowd average) when it has data.
 */
async function segmentsForEpisode(state, { title, season, episode, durationSec, year, mediaType } = {}) {
  const settings = state?.getSettings() || {};
  if (!settings.skipIntroOutro) return [];

  const seasonN = Number.isFinite(+season) && +season > 0 ? Math.floor(+season) : 1;
  const episodeN = Number.isFinite(+episode) && +episode > 0 ? Math.floor(+episode) : 1;
  const duration = Number.isFinite(+durationSec) && +durationSec > 0 ? +durationSec : undefined;
  const yearN = Number.isFinite(Number(String(year || '').slice(0, 4))) && Number(String(year || '').slice(0, 4)) > 0
    ? String(year).slice(0, 4)
    : undefined;
  const mediaTypeN = mediaType === 'movie' || mediaType === 'tv' ? mediaType : undefined;

  // IntroDB path — needs an IMDb id, resolved via the user's TMDB key.
  let introDb = [];
  if ((await tmdb.hasKey(state)) && title) {
    try {
      const match = await tmdb.bestMatch(state, { title, year: yearN, mediaType: mediaTypeN });
      if (match?.imdbId) {
        introDb = await introDbSegments({ imdbId: match.imdbId, season: seasonN, episode: episodeN, durationSec: duration });
      }
    } catch {
      introDb = [];
    }
  }

  // AniSkip paths — keyless v2 via the AniList MAL id first; the legacy
  // client-id GraphQL API is the fallback when the user configured it.
  let anime = [];
  if (title) {
    const media = await anilistMediaForTitle(title);
    if (media?.idMal) {
      anime = await aniSkipV2Segments({ malId: media.idMal, episode: episodeN, durationSec: duration });
    }
    if (!anime.length) {
      const clientId = String(settings.animeSkipClientId || '').trim();
      if (clientId && media?.id) {
        anime = await aniSkipSegments({ anilistId: media.id, episode: episodeN, durationSec: duration, clientId });
      }
    }
  }

  if (anime.length) return anime;
  return sanitizeSegments(introDb, duration);
}

/** The segment covering `positionSec`, if any. */
function segmentAt(segments, positionSec) {
  if (!Array.isArray(segments)) return null;
  for (const seg of segments) {
    if (positionSec >= seg.start && positionSec < seg.end) return seg;
  }
  return null;
}

module.exports = {
  TYPE,
  sanitizeSegments,
  segmentAt,
  segmentsForEpisode,
  parseRetryAfterSeconds,
  // Exported for tests / diagnostics.
  _internal: { introDbSegments, aniSkipSegments, aniSkipV2Segments, anilistIdForTitle, anilistMediaForTitle, mapAniSkipType, ANISKIP_SKIPPABLE },
};
