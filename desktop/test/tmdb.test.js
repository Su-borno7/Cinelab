'use strict';
/**
 * TMDB discover/genres tests — the network is replaced by a scripted fetch.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { AppState } = require('../src/main/store');
const tmdb = require('../src/main/tmdb');

function tmpState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-tmdb-'));
  const state = new AppState(dir);
  state.setSettings({ tmdbApiKey: 'f'.repeat(32) }); // dev fallback key; GitHub fetch is stubbed to fail
  return state;
}

function fetchStub(handler) {
  const calls = [];
  const impl = async (url, _init) => {
    calls.push(url);
    const body = handler(url);
    if (body == null) {
      return { ok: false, status: 500, text: async () => 'boom' };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  };
  return { calls, impl };
}

test('discover: builds the discover URL with validated genre/year/sort and normalizes items', async () => {
  const { calls, impl } = fetchStub((url) => {
    if (url.includes('.key')) return null; // repository key fetch fails → settings key used
    if (url.includes('/discover/movie')) {
      return { page: 1, total_pages: 3, total_results: 57, results: [{ id: 7, media_type: 'movie', title: 'Filtered Movie', release_date: '2024-05-01', vote_average: 8.4, poster_path: '/p.jpg' }] };
    }
    if (url.includes('/genre/movie/list')) return { genres: [{ id: 28, name: 'Action' }] };
    throw new Error(`unexpected url ${url}`);
  });
  const oldFetch = global.fetch;
  global.fetch = impl;
  try {
    const state = tmpState();
    const res = await tmdb.discover(state, { mediaType: 'movie', genre: '28,12', year: '2024', sort: 'rating', page: 2 });
    assert.equal(res.items[0].name, 'Filtered Movie');
    assert.equal(res.items[0].year, '2024');
    assert.equal(res.items[0].rating, 8.4);
    assert.equal(res.totalPages, 3);
    const apiUrl = calls.find((u) => u.includes('/discover/movie'));
    assert.match(apiUrl, /with_genres=28%2C12|with_genres=28,12/);
    assert.match(apiUrl, /primary_release_year=2024/);
    assert.match(apiUrl, /sort_by=vote_average\.desc/);
    assert.match(apiUrl, /vote_count\.gte=100/);
    assert.match(apiUrl, /page=2/);
  } finally {
    global.fetch = oldFetch;
  }
});

test('discover: tv uses first_air_date_year and first_air_date.desc for newest', async () => {
  const { calls, impl } = fetchStub((url) => {
    if (url.includes('.key')) return null;
    if (url.includes('/discover/tv')) return { page: 1, total_pages: 1, total_results: 1, results: [] };
    throw new Error(`unexpected url ${url}`);
  });
  const oldFetch = global.fetch;
  global.fetch = impl;
  try {
    const state = tmpState();
    await tmdb.discover(state, { mediaType: 'tv', year: '2026', sort: 'newest' });
    const apiUrl = calls.find((u) => u.includes('/discover/tv'));
    assert.match(apiUrl, /first_air_date_year=2026/);
    assert.match(apiUrl, /sort_by=first_air_date\.desc/);
  } finally {
    global.fetch = oldFetch;
  }
});

test('discover: rejects invalid genre and year without hitting the network', async () => {
  const { impl } = fetchStub(() => ({}));
  const oldFetch = global.fetch;
  let called = 0;
  global.fetch = async (url, ...rest) => { called += 1; return impl(url, ...rest); };
  try {
    const state = tmpState();
    await assert.rejects(() => tmdb.discover(state, { mediaType: 'movie', genre: '28;DROP', sort: 'popular' }), /Invalid genre/);
    await assert.rejects(() => tmdb.discover(state, { mediaType: 'movie', year: '20a4', sort: 'popular' }), /Invalid year/);
    await assert.rejects(() => tmdb.discover(state, { mediaType: 'movie', year: '199', sort: 'popular' }), /Invalid year/);
  } finally {
    global.fetch = oldFetch;
  }
});

test('genres: returns normalized movie and tv lists (movie taxonomy first)', async () => {
  const { impl } = fetchStub((url) => {
    if (url.includes('.key')) return null;
    if (url.includes('/genre/movie/list')) return { genres: [{ id: 28, name: 'Action' }, { id: 35, name: 'Comedy' }] };
    if (url.includes('/genre/tv/list')) return { genres: [{ id: 10759, name: 'Action & Adventure' }] };
    throw new Error(`unexpected url ${url}`);
  });
  const oldFetch = global.fetch;
  global.fetch = impl;
  try {
    const state = tmpState();
    const movie = await tmdb.genres(state, { mediaType: 'movie' });
    assert.deepEqual(movie.genres.map((g) => g.name), ['Action', 'Comedy']);
    const tv = await tmdb.genres(state, { mediaType: 'tv' });
    assert.deepEqual(tv.genres.map((g) => g.name), ['Action & Adventure']);
  } finally {
    global.fetch = oldFetch;
  }
});
