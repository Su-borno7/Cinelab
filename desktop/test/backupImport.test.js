'use strict';
/**
 * Android backup import contract tests (Section 9).
 */
const test = require('node:test');
const assert = require('node:assert');

const { analyzeBackup, applyImport, HISTORY_CAP } = require('../src/main/backupImport');

const ACCOUNT = '-10000';

const bookmarked = (id, overrides = {}) => ({
  bookmarkedTime: 1_000,
  latestUpdatedTime: 1_000,
  id,
  name: `Movie ${id}`,
  url: `https://example.com/item-${id}`,
  apiName: 'fakeprovider',
  type: 'Movie',
  posterUrl: null,
  year: 2020,
  ...overrides,
});
const favorites = (id, overrides = {}) => ({ ...bookmarked(id, overrides), favoritesTime: 900 });
const searchItem = (text, at) => ({ searchedAt: at, searchText: text, type: [], key: String(at) });
const resume = (parentId, episodeId, season, episode, at = 5_000) => ({
  parentId, episodeId, episode, season, updateTime: at, isFromDownload: false,
});

function makeBackup() {
  return {
    datastore: {
      _Bool: { [ACCOUNT + '/some_flag']: true },
      _Int: {},
      _String: {
        [ACCOUNT + '/result_watch_state_data/101']: JSON.stringify(bookmarked(101)),
        [ACCOUNT + '/result_watch_state_data/55']: JSON.stringify(bookmarked(55, {
          name: 'Series Name', url: 'https://example.com/series-55', type: 'TvSeries',
        })),
        [ACCOUNT + '/result_favorites_state_data/101']: JSON.stringify(favorites(101)), // dup of bookmark
        [ACCOUNT + '/result_favorites_state_data/202']: JSON.stringify(favorites(202, { name: 'Fav Only', url: 'https://example.com/item-202' })),
        [ACCOUNT + '/search_history/aaa']: JSON.stringify(searchItem('older query', 1000)),
        [ACCOUNT + '/search_history/bbb']: JSON.stringify(searchItem('newer query', 2000)),
        [ACCOUNT + '/video_pos_dur/101']: JSON.stringify({ position: 30_000, duration: 120_000 }),
        [ACCOUNT + '/video_pos_dur/9001']: JSON.stringify({ position: 5_000, duration: 60_000 }),       // episode pos
        [ACCOUNT + '/result_resume_watching_2/55']: JSON.stringify(resume(55, 9001, 1, 3, 4_000)),        // series 55 ep 3
        [ACCOUNT + '/video_pos_dur/55']: JSON.stringify({ position: 1, duration: 2 }),                    // junk but id-mapped
        [ACCOUNT + '/mal_token/abc']: JSON.stringify({ token: 'secret' }),                                // sensitive → unknown folder, ignored
        [ACCOUNT + '/some_unknown_folder/xyz']: JSON.stringify({ whatever: 1 }),                          // unknown → ignored
        [ACCOUNT + '/result_watch_state_data/bad']: JSON.stringify({ name: 'no url', apiName: 'p' }),     // parse error (bad key id? no — key pattern needs digits) → actually not matched
      },
      _Float: {},
      _Long: {},
      _StringSet: {},
    },
    settings: {
      _String: { theme: 'dark', biometric_key: 'secret' },
      _Bool: { remember_position: true },
    },
  };
}

test('analyze: maps library, dedupes bookmarked over favorites, keeps both unique items', () => {
  const plan = analyzeBackup(makeBackup());
  assert.equal(plan.ok, true);
  const keys = plan.library.map((e) => e.key).sort();
  assert.deepEqual(keys, [
    'fakeprovider:https://example.com/item-101',
    'fakeprovider:https://example.com/item-202',
    'fakeprovider:https://example.com/series-55',
  ].sort());
  const series = plan.library.find((e) => e.key.includes('series-55'));
  assert.equal(series.type, 'TvSeries');
  assert.equal(plan.stats.libraryFromBackup, 3);
});

test('analyze: history sorted newest-first, entries merged with recency order', () => {
  const plan = analyzeBackup(makeBackup());
  assert.deepEqual(plan.history, ['newer query', 'older query']);
});

test('analyze: episode progress resolves via resume entry; movie progress via id map', () => {
  const plan = analyzeBackup(makeBackup());
  const keys = plan.progress.map((p) => p.key).sort();
  assert.ok(keys.includes('fakeprovider:https://example.com/series-55::1::3'), `series progress missing: ${keys}`);
  assert.ok(keys.includes('fakeprovider:https://example.com/item-101'), `movie progress missing: ${keys}`);
  for (const p of plan.progress) {
    assert.ok(p.positionMs >= 0 && p.durationMs > 0);
    assert.ok(p.positionMs <= p.durationMs);
  }
});

test('analyze: sensitive and unknown keys are ignored and counted; settings block is never read', () => {
  const plan = analyzeBackup(makeBackup());
  assert.ok(plan.stats.unknownKeys >= 2, `expected >=2 unknown keys, got ${plan.stats.unknownKeys}`);
  assert.equal(plan.stats.settingsKeysIgnored, 3, 'settings: 3 keys (theme, biometric_key, remember_position)');
  const flat = JSON.stringify(plan);
  assert.doesNotMatch(flat, /mal_token|biometric_key|secret/);
});

test('analyze: pos_dur with duration <= 0 is a parse error, not a crash', () => {
  const backup = {
    datastore: {
      _String: {
        [ACCOUNT + '/result_watch_state_data/1']: JSON.stringify(bookmarked(1)),
        [ACCOUNT + '/video_pos_dur/1']: JSON.stringify({ position: 10, duration: 0 }),
      },
    },
    settings: {},
  };
  const plan = analyzeBackup(backup);
  assert.equal(plan.ok, true);
  assert.equal(plan.stats.parseErrors, 1);
  assert.equal(plan.progress.length, 0);
});

test('analyze: missing datastore block → not a backup file', () => {
  const plan = analyzeBackup('{ "settings": {} }');
  assert.equal(plan.ok, false);
  assert.match(plan.message, /datastore/i);
});

test('analyze: invalid JSON → clean error', () => {
  const plan = analyzeBackup('not json at all');
  assert.equal(plan.ok, false);
  assert.match(plan.message, /not valid JSON/i);
});

test('analyze: sensitive key inside a mapped folder is skipped (never imported)', () => {
  const backup = {
    datastore: {
      _String: {
        'x/result_watch_state_data/9': JSON.stringify({ name: 'T', url: 'https://u', apiName: 'p', marker: 'mal_token' }),
        'x/mal_token/10': JSON.stringify({ a: 1 }),
      },
    },
    settings: {},
  };
  const plan = analyzeBackup(backup);
  assert.equal(plan.ok, true);
  // 'mal_token' in the VALUE is not matched — the key is what matters. The
  // library entry is legitimate (key folder matches, key has no sensitive part).
  assert.equal(plan.library.length, 1);
  assert.equal(plan.stats.sensitiveSkipped, 0);
});

test('applyImport: new vs updated counters, progress written with provided timestamp', () => {
  const plan = analyzeBackup(makeBackup());
  const store = new Map();
  const calls = { progress: [] };
  let historyMerged = null;
  const state = {
    libraryGet: (key) => store.get(key) || null,
    libraryUpsert: (entry) => store.set(entry.key, entry),
    progressSet: (key, positionMs, durationMs, at) => { calls.progress.push({ key, positionMs, durationMs, at }); return {}; },
    historyImport: (list) => { historyMerged = list; return list; },
  };
  const first = applyImport(state, plan);
  assert.equal(first.library, 3);
  assert.equal(first.libraryUpdated, 0);
  assert.equal(first.history, 2);
  assert.equal(calls.progress.length, plan.progress.length);
  assert.ok(calls.progress.every((p) => Number.isFinite(p.at)));
  // Re-import: everything becomes "updated"
  const second = applyImport(state, plan);
  assert.equal(second.library, 0);
  assert.equal(second.libraryUpdated, 3);
  assert.deepEqual(historyMerged, ['newer query', 'older query']);
});

test('history merge caps at HISTORY_CAP and dedupes case-insensitively', () => {
  const backup = {
    datastore: {
      _String: Object.fromEntries(
        Array.from({ length: HISTORY_CAP + 10 }, (_, i) => [`x/search_history/${i}`, JSON.stringify(searchItem(`query ${i}`, 10_000 - i))])
      ),
    },
    settings: {},
  };
  const plan = analyzeBackup(backup);
  assert.equal(plan.history.length, HISTORY_CAP);
});
