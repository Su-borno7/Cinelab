'use strict';
/**
 * Skip segments — targeted tests for the hardening round:
 *   - IntroDB 429 and AniList/AniSkip transient failures are never cached
 *   - AniSkip v2 (keyless) works via the AniList MAL id, no client id needed
 *   - bestMatch prefers exact title → 4-digit year → popularity, honoring mediaType
 *   - segmentsForEpisode forwards year/mediaType into the TMDB match
 * Network is stubbed; no external requests.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { AppState } = require('../src/main/store');
const skip = require('../src/main/skip');
const tmdb = require('../src/main/tmdb');

function tempState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-skip-'));
  return new AppState(dir);
}

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ 'content-type': 'application/json' }, headers),
  });
}

/** Install a fetch stub routing by URL substring. `routes`: [needle, Response | (url, opts) => Response]. */
function stubFetch(routes, calls) {
  const original = global.fetch;
  const list = calls || [];
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    list.push({ url: u, method: opts.method || 'GET', body: opts.body });
    for (const [needle, responder] of routes) {
      if (u.includes(needle)) {
        if (typeof responder === 'function') return responder(u, opts);
        // A pre-built Response can only have its body consumed once — every
        // request gets its own clone.
        return responder.clone();
      }
    }
    throw new Error(`Unexpected fetch in test: ${u}`);
  };
  return () => { global.fetch = original; };
}

function tmdbSearchFixture(results, calls) {
  return [
    ['raw.githubusercontent.com/Su-borno7/cinelab/main/tmdb.key', jsonResponse({}, 404)],
    ['/search/multi', jsonResponse({ results })],
  ];
}

/* ── IntroDB 429: never cached ─────────────────────────────────────────────── */

test('skip: an IntroDB 429 is returned uncached — the next call retries the API', async (t) => {
  const state = tempState();
  state.setSettings({ tmdbApiKey: 'test-tmdb-key', skipIntroOutro: true });
  let introdbCalls = 0;
  const calls = [];
  const restore = stubFetch([
    ...tmdbSearchFixture([{ id: 42, media_type: 'tv', name: 'Skip Test Rate Limited', first_air_date: '2019-01-01', popularity: 5 }]),
    ['/tv/42/external_ids', jsonResponse({ imdb_id: 'tt-ratelimit-1' })],
    ['api.introdb.app/segments', () => {
      introdbCalls += 1;
      return introdbCalls === 1
        ? new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } })
        : jsonResponse({ intro: { start_sec: 10, end_sec: 70 } });
    }],
    // AniList down — tolerated (transient, uncached)
    ['graphql.anilist.co', jsonResponse({}, 500)],
  ], calls);
  t.after(restore);

  const first = await skip.segmentsForEpisode(state, { title: 'Skip Test Rate Limited', season: 1, episode: 1 });
  assert.deepStrictEqual(first, [], '429 resolves to empty, never throws');
  const second = await skip.segmentsForEpisode(state, { title: 'Skip Test Rate Limited', season: 1, episode: 1 });
  assert.deepStrictEqual(second, [{ start: 10, end: 70, type: 'intro' }], 'a later call sees fresh data — no poisoned cache');
  assert.equal(introdbCalls, 2, 'the 429 body was never served from cache');
});

/* ── AniSkip v2 (keyless) ────────────────────────────────────────────────────── */

test('skip: AniSkip v2 works keylessly via the AniList MAL id — no client id, no TMDB key', async (t) => {
  const state = tempState();
  state.setSettings({ skipIntroOutro: true }); // no tmdbApiKey, no animeSkipClientId
  const calls = [];
  const restore = stubFetch([
    ['graphql.anilist.co', jsonResponse({ data: { Page: { media: [{ id: 1234, idMal: 999 }] } } })],
    ['api.aniskip.com/v2/skip-times/999/3', jsonResponse({
      found: true,
      results: [
        { interval: { startTime: 1300, endTime: 1420 }, skipType: 'ed' },
        { interval: { startTime: 5, endTime: 95 }, skipType: 'op' },
        { interval: { startTime: 100, endTime: 200 }, skipType: 'recap' },
        { interval: { startTime: 250, endTime: 300 }, skipType: 'mixed-credits' }, // unmapped → dropped
      ],
      statusCode: 200,
    })],
  ], calls);
  t.after(restore);

  const segments = await skip.segmentsForEpisode(state, { title: 'Skip Test V2 Fixture', season: 1, episode: 3, durationSec: 1500 });
  assert.deepStrictEqual(segments, [
    { start: 5, end: 95, type: 'intro' },
    { start: 100, end: 200, type: 'recap' },
    { start: 1300, end: 1420, type: 'outro' },
  ]);
  const v2 = calls.find((c) => c.url.includes('api.aniskip.com/v2/skip-times/999/3'));
  assert.ok(v2, 'the v2 endpoint was hit with the MAL id');
  assert.match(v2.url, /types(?:%5B%5D|\[\])=op/, 'op requested');
  assert.match(v2.url, /types(?:%5B%5D|\[\])=ed/, 'ed requested');
  assert.equal(calls.filter((c) => c.url.includes('api.anime-skip.com')).length, 0, 'legacy client-id API not called');
  assert.equal(calls.filter((c) => c.url.includes('themoviedb.org')).length, 0, 'v2 needs no TMDB key');
});

test('skip: an AniSkip v2 500 is not cached — the next call retries', async (t) => {
  const state = tempState();
  state.setSettings({ skipIntroOutro: true });
  let v2Calls = 0;
  const calls = [];
  const restore = stubFetch([
    ['graphql.anilist.co', jsonResponse({ data: { Page: { media: [{ id: 4321, idMal: 888 }] } } })],
    ['api.aniskip.com/v2/skip-times/888/1', () => {
      v2Calls += 1;
      return v2Calls === 1
        ? jsonResponse({}, 500)
        : jsonResponse({ found: true, results: [{ interval: { startTime: 10, endTime: 80 }, skipType: 'op' }] });
    }],
  ], calls);
  t.after(restore);

  const first = await skip.segmentsForEpisode(state, { title: 'Skip Test V2 Flaky', season: 1, episode: 1 });
  assert.deepStrictEqual(first, []);
  const second = await skip.segmentsForEpisode(state, { title: 'Skip Test V2 Flaky', season: 1, episode: 1 });
  assert.deepStrictEqual(second, [{ start: 10, end: 80, type: 'intro' }]);
  assert.equal(v2Calls, 2);
});

test('skip: an AniList failure is not cached — the next call retries the lookup', async (t) => {
  const state = tempState();
  state.setSettings({ skipIntroOutro: true });
  let anilistCalls = 0;
  const calls = [];
  const restore = stubFetch([
    ['graphql.anilist.co', () => {
      anilistCalls += 1;
      return anilistCalls === 1
        ? jsonResponse({}, 500)
        : jsonResponse({ data: { Page: { media: [{ id: 555, idMal: 777 }] } } });
    }],
    ['api.aniskip.com/v2/skip-times/777/1', jsonResponse({ found: true, results: [{ interval: { startTime: 12, endTime: 90 }, skipType: 'op' }] })],
  ], calls);
  t.after(restore);

  const first = await skip.segmentsForEpisode(state, { title: 'Skip Test Anilist Flaky', season: 1, episode: 1 });
  assert.deepStrictEqual(first, []);
  const second = await skip.segmentsForEpisode(state, { title: 'Skip Test Anilist Flaky', season: 1, episode: 1 });
  assert.deepStrictEqual(second, [{ start: 12, end: 90, type: 'intro' }]);
  assert.equal(anilistCalls, 2, 'the AniList error response was not served from cache');
});

test('skip: legacy AnimeSkip "no show found" IS cached (a legitimate negative)', async (t) => {
  const state = tempState();
  state.setSettings({ skipIntroOutro: true, animeSkipClientId: 'test-client' });
  let aniskipCalls = 0;
  const calls = [];
  const restore = stubFetch([
    // no idMal → v2 cannot run; legacy path taken
    ['graphql.anilist.co', jsonResponse({ data: { Page: { media: [{ id: 77 }] } } })],
    ['api.anime-skip.com/graphql', () => {
      aniskipCalls += 1;
      return jsonResponse({ data: { findShowsByExternalId: [] } });
    }],
  ], calls);
  t.after(restore);

  const first = await skip.segmentsForEpisode(state, { title: 'Skip Test No Show Cached', season: 1, episode: 1 });
  assert.deepStrictEqual(first, []);
  const second = await skip.segmentsForEpisode(state, { title: 'Skip Test No Show Cached', season: 1, episode: 1 });
  assert.deepStrictEqual(second, []);
  assert.equal(aniskipCalls, 1, 'a definitive no-data answer is cached');
});

/* ── bestMatch ranking ─────────────────────────────────────────────────────── */

test('bestMatch: exact title beats popularity; year breaks ties within exact matches', async (t) => {
  const state = tempState();
  state.setSettings({ tmdbApiKey: 'test-tmdb-key' });
  const calls = [];
  const restore = stubFetch([
    ...tmdbSearchFixture([
      { id: 1, media_type: 'movie', title: 'Zebra', popularity: 50, release_date: '1999-01-01' },
      { id: 2, media_type: 'movie', title: 'The Show', popularity: 1, release_date: '2001-01-01' },
      { id: 3, media_type: 'movie', title: 'The Show', popularity: 10, release_date: '2019-01-01' },
    ]),
    ['/movie/3/external_ids', jsonResponse({ imdb_id: 'tt-rank-3' })],
    ['/movie/2/external_ids', jsonResponse({ imdb_id: 'tt-rank-2' })],
  ], calls);
  t.after(restore);

  const overall = await tmdb.bestMatch(state, { title: 'The Show' });
  assert.equal(overall.id, 3, 'exact title match wins; popularity ranks within that tier');
  const byYear = await tmdb.bestMatch(state, { title: 'The Show', year: '2001' });
  assert.equal(byYear.id, 2, 'the 4-digit year match wins over the more popular candidate');
});

test('bestMatch: mediaType narrows the pool before ranking', async (t) => {
  const state = tempState();
  state.setSettings({ tmdbApiKey: 'test-tmdb-key' });
  const calls = [];
  const restore = stubFetch([
    ...tmdbSearchFixture([
      { id: 11, media_type: 'movie', title: 'Same Name', popularity: 999, release_date: '2012-05-01' },
      { id: 12, media_type: 'tv', name: 'Same Name', popularity: 1, first_air_date: '2012-06-01' },
    ]),
    ['/tv/12/external_ids', jsonResponse({ imdb_id: 'tt-mt-tv' })],
  ], calls);
  t.after(restore);

  const match = await tmdb.bestMatch(state, { title: 'Same Name', mediaType: 'tv' });
  assert.equal(match.id, 12, 'the TV entry is picked when mediaType=tv, despite lower popularity');
  assert.equal(match.mediaType, 'tv');
});

test('skip: year and mediaType travel from segmentsForEpisode into bestMatch', async (t) => {
  const state = tempState();
  state.setSettings({ tmdbApiKey: 'test-tmdb-key', skipIntroOutro: true });
  const calls = [];
  const restore = stubFetch([
    ...tmdbSearchFixture([
      { id: 21, media_type: 'movie', title: 'Skip Year Query', popularity: 999, release_date: '2016-01-01' },
      { id: 22, media_type: 'tv', name: 'Skip Year Query', popularity: 1, first_air_date: '2015-01-01' },
    ]),
    ['/tv/22/external_ids', jsonResponse({ imdb_id: 'tt-forward-tv' })],
    ['api.introdb.app/segments', jsonResponse({ intro: { start_sec: 30, end_sec: 90 } })],
    // no AniList registration — if the call throws, the path fails soft to []
  ], calls);
  t.after(restore);

  const segments = await skip.segmentsForEpisode(state, { title: 'Skip Year Query', season: 1, episode: 2, year: '2015', mediaType: 'tv' });
  assert.deepStrictEqual(segments, [{ start: 30, end: 90, type: 'intro' }]);
  const introdb = calls.find((c) => c.url.includes('api.introdb.app/segments'));
  assert.ok(introdb, 'IntroDB was queried');
  assert.match(introdb.url, /imdb_id=tt-forward-tv/, 'the TV id resolved via the forwarded mediaType won');
});
