'use strict';
/**
 * TMDB key resolution — the app fetches its key from the Cinelab GitHub repo
 * (raw file), with the user's manual Setting as fallback. Network is stubbed.
 */
const test = require('node:test');
const assert = require('node:assert');

const GH_KEY = 'a'.repeat(32);           // v3-shaped
const MANUAL_KEY = 'b'.repeat(32);

function fakeState(manualKey = '') {
  return { getSettings: () => ({ tmdbApiKey: manualKey }) };
}

function stubFetch(t, handler) {
  const calls = [];
  const original = global.fetch;
  global.fetch = async (url, opts) => {
    calls.push(String(url));
    return handler(String(url), opts);
  };
  t.after(() => { global.fetch = original; });
  return calls;
}

const okResponse = (body) => ({ ok: true, status: 200, text: async () => body });
const notFound = () => ({ ok: false, status: 404, text: async () => '404: Not Found' });

function freshModules() {
  for (const name of ['../src/main/tmdbKey', '../src/main/tmdb']) {
    delete require.cache[require.resolve(name)];
  }
  return { tmdbKey: require('../src/main/tmdbKey'), tmdb: require('../src/main/tmdb') };
}

test('a baked-in release key wins over repository and manual keys without any network call', async (t) => {
  const os = require('os');
  const path = require('path');
  const fs = require('fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-baked-'));
  fs.writeFileSync(path.join(dir, 'tmdb.key'), GH_KEY + '\n');
  const originalResources = process.resourcesPath;
  process.resourcesPath = dir;
  t.after(() => {
    if (originalResources === undefined) delete process.resourcesPath;
    else process.resourcesPath = originalResources;
  });
  stubFetch(t, () => { throw new Error('network must not be touched'); });
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  assert.equal(await tmdbKey.resolveKey(fakeState(MANUAL_KEY)), GH_KEY);
});

test('a baked empty placeholder is ignored', async (t) => {
  const os = require('os');
  const path = require('path');
  const fs = require('fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-baked-empty-'));
  fs.writeFileSync(path.join(dir, 'tmdb.key'), '');
  const originalResources = process.resourcesPath;
  process.resourcesPath = dir;
  t.after(() => {
    if (originalResources === undefined) delete process.resourcesPath;
    else process.resourcesPath = originalResources;
  });
  stubFetch(t, () => notFound());
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  assert.equal(await tmdbKey.resolveKey(fakeState(MANUAL_KEY)), MANUAL_KEY);
});

test('repository key wins when both repository and manual key exist', async (t) => {
  const calls = stubFetch(t, () => okResponse(GH_KEY + '\n'));
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  const key = await tmdbKey.resolveKey(fakeState(MANUAL_KEY));
  assert.equal(key, GH_KEY);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('raw.githubusercontent.com'));
});

test('repository 404 falls back to the manually configured key', async (t) => {
  stubFetch(t, () => notFound());
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  assert.equal(await tmdbKey.resolveKey(fakeState(MANUAL_KEY)), MANUAL_KEY);
  assert.equal(await tmdbKey.resolveKey(fakeState('')), null);
});

test('repository garbage body is rejected and falls back', async (t) => {
  stubFetch(t, () => okResponse('<html><body>404 page</body></html>'));
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  assert.equal(await tmdbKey.resolveKey(fakeState(MANUAL_KEY)), MANUAL_KEY);
  assert.equal(await tmdbKey.resolveKey(fakeState('')), null);
});

test('repository fetch network error falls back', async (t) => {
  stubFetch(t, () => { throw new Error('socket hang up'); });
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  assert.equal(await tmdbKey.resolveKey(fakeState(MANUAL_KEY)), MANUAL_KEY);
});

test('a valid key is served from the in-memory cache (one fetch)', async (t) => {
  const calls = stubFetch(t, () => okResponse(GH_KEY));
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  const first = await tmdbKey.resolveKey(fakeState(''));
  const second = await tmdbKey.resolveKey(fakeState(''));
  assert.equal(first, GH_KEY);
  assert.equal(second, GH_KEY);
  assert.equal(calls.length, 1);
});

test('stale cache is kept when a background refresh fails', async (t) => {
  let mode = 'ok';
  stubFetch(t, () => (mode === 'ok' ? okResponse(GH_KEY) : notFound()));
  const { tmdbKey } = freshModules();
  tmdbKey.invalidateCache();
  assert.equal(await tmdbKey.githubKey({ forceRefresh: true }), GH_KEY);
  mode = 'fail';
  // force a refresh path by expiring the cache through invalidateCache + warm manual state:
  assert.equal(await tmdbKey.githubKey({ forceRefresh: true }), GH_KEY, 'stale key must survive a failed refresh');
});

test('tmdb.list rejects with TMDB_NO_KEY when no key is available anywhere', async (t) => {
  stubFetch(t, () => notFound());
  const { tmdb } = freshModules();
  await assert.rejects(
    () => tmdb.list(fakeState(''), { mediaType: 'movie', section: 'trending', page: 1 }),
    /TMDB API key unavailable/,
  );
});

test('tmdb resolves the repository key and passes it to the API', async (t) => {
  const seen = [];
  stubFetch(t, (url) => {
    seen.push(String(url));
    if (String(url).includes('raw.githubusercontent.com')) return okResponse(GH_KEY);
    return { ok: true, status: 200, json: async () => ({}), text: async () => JSON.stringify({ results: [], page: 1, total_pages: 1, total_results: 0 }) };
  });
  const { tmdb } = freshModules();
  await tmdb.list(fakeState(''), { mediaType: 'movie', section: 'trending', page: 2 });
  const apiCall = seen.find((u) => u.includes('api.themoviedb.org'));
  assert.ok(apiCall, 'a TMDB API call must be made');
  assert.ok(apiCall.includes(`api_key=${GH_KEY}`), 'the repository key must be used');
});

/* ── 401 fallback chain (session-rejected keys) ────────────────────────────── */

const SHARED_KEY = 'c'.repeat(32); // the repository key TMDB rejects in these tests

test('HTTP 401 on the shared key is retried once with the manual key, then never used again', async (t) => {
  const calls = [];
  stubFetch(t, (url) => {
    calls.push(String(url));
    if (String(url).includes('raw.githubusercontent.com')) return okResponse(SHARED_KEY);
    if (String(url).includes('api_key=' + SHARED_KEY)) return { ok: false, status: 401, text: async () => '{"status_message":"Invalid API key"}' };
    if (String(url).includes('api_key=' + MANUAL_KEY)) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ results: [{ id: 1, media_type: 'movie', title: 'Fallback Hit' }], page: 1, total_pages: 1, total_results: 1 }) };
    }
    throw new Error('Unexpected fetch: ' + url);
  });
  const { tmdbKey, tmdb } = freshModules();
  tmdbKey.invalidateCache();

  const out = await tmdb.discover(fakeState(MANUAL_KEY), { mediaType: 'movie', section: 'popular', page: 1 });
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].name, 'Fallback Hit');
  assert.equal(calls.filter((u) => u.includes('api_key=' + SHARED_KEY)).length, 1, 'shared key tried exactly once');
  assert.equal(calls.filter((u) => u.includes('api_key=' + MANUAL_KEY)).length, 1, 'manual key retried exactly once');

  // once rejected, the shared key is skipped entirely for the rest of the session
  calls.length = 0;
  const again = await tmdb.discover(fakeState(MANUAL_KEY), { mediaType: 'movie', section: 'popular', page: 2 });
  assert.equal(calls.filter((u) => u.includes('api_key=' + SHARED_KEY)).length, 0, 'rejected key never used again');
  assert.ok(calls.some((u) => u.includes('api_key=' + MANUAL_KEY)), 'manual key used directly');
});

test('when both keys are rejected, TMDB_BAD_KEY is thrown and the shared key is not served again', async (t) => {
  const calls = [];
  stubFetch(t, (url) => {
    calls.push(String(url));
    if (String(url).includes('raw.githubusercontent.com')) return okResponse(SHARED_KEY);
    return { ok: false, status: 401, text: async () => '{"status_message":"Invalid API key"}' };
  });
  const { tmdbKey, tmdb } = freshModules();
  tmdbKey.invalidateCache();

  await assert.rejects(
    () => tmdb.discover(fakeState(MANUAL_KEY), { mediaType: 'movie', section: 'popular', page: 3 }),
    (err) => err && err.code === 'TMDB_BAD_KEY',
  );
  // the shared key is marked rejected — a later resolveKey must not return it
  const key = await tmdbKey.resolveKey(fakeState(''));
  assert.equal(key, null, 'rejected shared key is skipped; no manual key configured → null');
});
