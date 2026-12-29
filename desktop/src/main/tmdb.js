'use strict';
/**
 * TMDB (themoviedb.org) client — powers the Explore screen and best-effort
 * ID resolution for skip segments and Trakt scrobbling.
 *
 * Keys come from the Cinelab GitHub repository (see tmdbKey.js) or the baked
 * release key; the user's own key (Settings → Explore & tracking) is the
 * fallback and takes over automatically when the shared key is rejected with
 * HTTP 401. Attribution to TMDB is required by their terms and is shown on
 * the Explore screen.
 *
 * Results are cached in-memory (lists 10 minutes, ID lookups 24 hours),
 * LRU-capped, so re-opening Explore does not hammer the API.
 */
const { fetchJson } = require('./http');
const { LruCache } = require('./cache');
const tmdbKey = require('./tmdbKey');

const BASE = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p';
const LIST_TTL_MS = 10 * 60 * 1000;
const ID_TTL_MS = 24 * 60 * 60 * 1000;
const GENRE_TTL_MS = ID_TTL_MS;

const listCache = new LruCache(500);
const idCache = new LruCache(1000);

/** The effective key — fetched from the Cinelab GitHub repository, manual setting as fallback. */
async function resolveApiKey(state) {
  return tmdbKey.resolveKey(state);
}

function missingKeyError() {
  const err = new Error('TMDB API key unavailable — the key could not be fetched from the Cinelab repository. Paste your own key in Settings → Explore & tracking, or try again later.');
  err.code = 'TMDB_NO_KEY';
  return err;
}

async function ensureKey(state) {
  if (!(await resolveApiKey(state))) throw missingKeyError();
}

async function hasKey(state) {
  return !!(await resolveApiKey(state));
}

function badKeyError() {
  const friendly = new Error('TMDB rejected the API key (HTTP 401). Check it in Settings → Explore & tracking.');
  friendly.code = 'TMDB_BAD_KEY';
  return friendly;
}

async function tmdbFetch(state, path, params = {}) {
  const key = await resolveApiKey(state);
  if (!key) throw missingKeyError();
  const doFetch = (k) => {
    const url = new URL(BASE + path);
    url.searchParams.set('api_key', k);
    for (const [name, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(name, String(v));
    }
    return fetchJson(url.toString());
  };
  try {
    return await doFetch(key);
  } catch (err) {
    if (err && err.status === 401) {
      // The shared (baked/repository) key may be stale — drop it and retry
      // once with the next key in line, usually the user's manual setting.
      tmdbKey.reportUnauthorized(key);
      const fallback = await tmdbKey.resolveKey(state);
      if (fallback && fallback !== key) {
        try {
          return await doFetch(fallback);
        } catch (err2) {
          if (err2 && err2.status === 401) {
            tmdbKey.reportUnauthorized(fallback);
            throw badKeyError();
          }
          throw err2;
        }
      }
      throw badKeyError();
    }
    throw err;
  }
}

function imageUrl(path, size) {
  return path ? `${IMG}/${size || 'w500'}${path}` : null;
}

function mediaTypeOf(raw, fallback) {
  if (raw && raw.media_type === 'tv') return 'tv';
  if (raw && raw.media_type === 'movie') return 'movie';
  if (raw && raw.title) return 'movie';
  if (raw && raw.name) return 'tv';
  return fallback || 'movie';
}

function normalizeItem(raw, fallbackType) {
  if (!raw) return null;
  const mediaType = mediaTypeOf(raw, fallbackType);
  const name = raw.title || raw.name || 'Untitled';
  const date = raw.release_date || raw.first_air_date || '';
  return {
    id: raw.id,
    mediaType,
    name,
    originalName: raw.original_title || raw.original_name || name,
    posterUrl: imageUrl(raw.poster_path, 'w500'),
    backdropUrl: imageUrl(raw.backdrop_path, 'w1280'),
    year: date ? String(date).slice(0, 4) : '',
    rating: typeof raw.vote_average === 'number' ? Math.round(raw.vote_average * 10) / 10 : null,
    votes: raw.vote_count ?? null,
    overview: raw.overview || '',
  };
}

const DISCOVER_SORTS = { popular: 'popularity.desc', rating: 'vote_average.desc' };

/**
 * Server-side discovery — the only TMDB endpoint that honors genre/year filters.
 * genre: comma-separated numeric ids (validated). year: 4-digit release year.
 * sort: popular | rating | newest. When rating is picked, a vote_count floor
 * keeps 9.9-with-2-votes noise out of the top of the list.
 */
async function discover(state, { mediaType = 'movie', genre = '', year = '', sort = 'popular', page = 1 } = {}) {
  const mt = mediaType === 'tv' ? 'tv' : 'movie';
  const g = String(genre || '').replace(/\s+/g, '');
  if (g && !/^\d+(,\d+)*$/.test(g)) throw new Error('Invalid genre filter');
  const y = String(year || '').trim();
  if (y && !/^(19|20)\d{2}$/.test(y)) throw new Error('Invalid year filter');
  await ensureKey(state); // only after cheap input validation — no network for bad filters
  const p = Number.parseInt(String(page || 1), 10);
  const pageNum = Number.isFinite(p) && p > 0 ? Math.min(p, 500) : 1;
  const sortKey = (sort === 'rating' || sort === 'newest' || sort === 'popular') ? sort : 'popular';
  const sortBy = sortKey === 'newest'
    ? (mt === 'tv' ? 'first_air_date.desc' : 'primary_release_date.desc')
    : DISCOVER_SORTS[sortKey];
  const params = { page: pageNum, sort_by: sortBy, include_adult: 'false' };
  if (g) params.with_genres = g;
  if (y) { if (mt === 'tv') params.first_air_date_year = y; else params.primary_release_year = y; }
  if (sortBy === 'vote_average.desc') params['vote_count.gte'] = 100;
  const cacheKey = `discover:${mt}:${g}:${y}:${sortKey}:${pageNum}`;
  const cached = listCache.get(cacheKey);
  if (cached) return cached;

  const data = await tmdbFetch(state, `/discover/${mt}`, params);
  const items = (data?.results || []).map((r) => normalizeItem(r, mt)).filter(Boolean);
  const payload = { items, page: data?.page || 1, totalPages: Math.min(Number(data?.total_pages) || 1, 500), totalResults: data?.total_results || items.length };
  return listCache.set(cacheKey, payload, LIST_TTL_MS);
}

/** Genre list for a media type (TMDB keeps separate movie/TV taxonomies). */
async function genres(state, { mediaType = 'movie' } = {}) {
  await ensureKey(state);
  const mt = mediaType === 'tv' ? 'tv' : 'movie';
  const cacheKey = `genres:${mt}`;
  const cached = listCache.get(cacheKey);
  if (cached) return cached;

  const data = await tmdbFetch(state, `/genre/${mt}/list`, {});
  const list = (data && Array.isArray(data.genres) ? data.genres : [])
    .filter((g) => g && typeof g.id === 'number' && g.name)
    .map((g) => ({ id: g.id, name: String(g.name) }));
  const payload = { genres: list };
  return listCache.set(cacheKey, payload, GENRE_TTL_MS);
}

const LIST_PATHS = {
  trending: (mt) => `/trending/${mt}/week`,
  popular: (mt) => `/${mt}/popular`,
  topRated: (mt) => `/${mt}/top_rated`,
  nowPlaying: (mt) => (mt === 'tv' ? '/tv/airing_today' : '/movie/now_playing'),
  upcoming: (mt) => (mt === 'tv' ? '/tv/on_the_air' : '/movie/upcoming'),
};

/**
 * Fetch a normalized list for the Explore screen.
 * section: trending | popular | topRated | nowPlaying | upcoming
 */
async function list(state, { mediaType = 'movie', section = 'trending', page = 1 } = {}) {
  await ensureKey(state);
  const mt = mediaType === 'tv' ? 'tv' : 'movie';
  const build = LIST_PATHS[section] || LIST_PATHS.trending;
  const path = build(mt);
  const cacheKey = `list:${path}:${page}`;
  const cached = listCache.get(cacheKey);
  if (cached) return cached;

  const data = await tmdbFetch(state, path, { page });
  const items = (data?.results || []).map((r) => normalizeItem(r, mt)).filter(Boolean);
  const payload = { items, page: data?.page || 1, totalPages: data?.total_pages || 1, totalResults: data?.total_results || items.length };
  return listCache.set(cacheKey, payload, LIST_TTL_MS);
}

/** Multi-search (movies + TV). */
async function search(state, { query, page = 1 } = {}) {
  await ensureKey(state);
  const q = String(query || '').trim();
  if (!q) return { items: [], page: 1, totalPages: 1, totalResults: 0 };
  const cacheKey = `search:${q.toLowerCase()}:${page}`;
  const cached = listCache.get(cacheKey);
  if (cached) return cached;

  const data = await tmdbFetch(state, '/search/multi', { query: q, page, include_adult: 'false' });
  const items = (data?.results || [])
    .filter((r) => !r.media_type || r.media_type === 'movie' || r.media_type === 'tv')
    .map((r) => normalizeItem(r))
    .filter(Boolean);
  const payload = { items, page: data?.page || 1, totalPages: data?.total_pages || 1, totalResults: data?.total_results || items.length };
  return listCache.set(cacheKey, payload, LIST_TTL_MS);
}

/** External IDs (IMDb, TVDB) for a movie/tv id. Cached for 24h. */
async function externalIds(state, { mediaType = 'movie', id } = {}) {
  await ensureKey(state);
  const mt = mediaType === 'tv' ? 'tv' : 'movie';
  if (!id) return { imdbId: null, tvdbId: null };
  const cacheKey = `ids:${mt}:${id}`;
  const cached = idCache.get(cacheKey);
  if (cached) return cached;

  const data = await tmdbFetch(state, `/${mt}/${id}/external_ids`);
  const payload = { imdbId: data?.imdb_id || null, tvdbId: data?.tvdb_id || null };
  return idCache.set(cacheKey, payload, ID_TTL_MS);
}

/**
 * Best-effort match of a free-form title to a TMDB entry.
 * Used to resolve crowdsourced-tracking IDs for titles that came from
 * extensions (which carry no TMDB/IMDb ids of their own).
 * Returns { id, mediaType, imdbId, year } or null.
 */
async function bestMatch(state, { title, year, mediaType } = {}) {
  await ensureKey(state);
  const q = String(title || '').trim();
  if (!q) return null;
  const data = await tmdbFetch(state, '/search/multi', { query: q, include_adult: 'false' });
  const results = (data?.results || []).filter((r) => !r.media_type || r.media_type === 'movie' || r.media_type === 'tv');
  if (!results.length) return null;

  // Prefer the requested kind when the caller knows it (episodes are always TV,
  // movies are movies) — a title that exists as both used to resolve arbitrarily.
  const mt = mediaType === 'movie' || mediaType === 'tv' ? mediaType : null;
  const typed = mt ? results.filter((r) => (r.media_type || '') === mt) : [];
  const pool = typed.length ? typed : results;

  // Rank: exact title first, then a 4-digit year match, then popularity.
  const norm = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const qNorm = norm(q);
  const titleOf = (r) => norm(r.title || r.name);
  const originalOf = (r) => norm(r.original_title || r.original_name);
  const isExact = (r) => !!qNorm && (titleOf(r) === qNorm || originalOf(r) === qNorm);
  const yearOf = (r) => String(r.release_date || r.first_air_date || '').slice(0, 4);
  const y = year ? String(year).slice(0, 4) : '';
  const isYear = (r) => !!y && yearOf(r) === y;
  const popularity = (r) => Number(r.popularity) || 0;
  const ranked = [...pool].sort((a, b) => {
    if (isExact(a) !== isExact(b)) return isExact(a) ? -1 : 1;
    if (isYear(a) !== isYear(b)) return isYear(a) ? -1 : 1;
    return popularity(b) - popularity(a);
  });
  const pick = ranked[0];
  const item = normalizeItem(pick);
  const ids = await externalIds(state, { mediaType: item.mediaType, id: item.id });
  return { id: item.id, mediaType: item.mediaType, name: item.name, year: item.year, imdbId: ids.imdbId };
}

module.exports = {
  hasKey,
  list,
  discover,
  genres,
  search,
  externalIds,
  bestMatch,
  resolveApiKey,
  // Exported for tests.
  _internal: { normalizeItem, LIST_PATHS },
};
