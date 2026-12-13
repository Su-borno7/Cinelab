'use strict';
/**
 * Unified search (port of SearchUnifierTest / SearchUnifierNumericTitlesTest /
 * SearchUnifierRankingTest from the Android app). Items are plain bridge-shaped
 * search results: { name, url, apiName, type, year?, posterUrl?, quality?, score? }.
 */
const test = require('node:test');
const assert = require('node:assert');

const U = require('../src/renderer/lib/unify');

const item = (apiName, name, url, { year = null, type = 'Movie', posterUrl = null, quality = null, score = null } = {}) =>
  ({ apiName, name, url, year, type, posterUrl, quality, score });

const allSources = (entry) => entry.sources.map((s) => s.apiName);

// ---------- normalization & keys ----------

test('normalizeTitle keeps Bengali letters', () => {
  const normalized = U.normalizeTitle('পুষ্পা: দ্য রাইজ');
  assert.ok(normalized.length > 0);
  assert.ok(normalized.includes('পুষ্প'));
});

test('normalizeTitle keeps Japanese and Arabic letters', () => {
  assert.equal(U.normalizeTitle('鬼滅の刃'), '鬼滅の刃');
  assert.ok(U.normalizeTitle('الفيل الأزرق').length > 0);
});

test('different Bengali titles do not collapse into one key', () => {
  assert.notEqual(U.normalizeTitle('পুষ্পা: দ্য রাইজ'), U.normalizeTitle('পুষ্পা: দ্য রুল'));
});

test('numeric-only titles keep their own key', () => {
  assert.equal(U.normalizeTitle('1917'), '1917');
  assert.equal(U.normalizeTitle('2012'), '2012');
  assert.notEqual(U.normalizeTitle('1917'), U.normalizeTitle('2012'));
});

test('bracket-only titles do not collapse into an empty key', () => {
  assert.ok(U.normalizeTitle('[REC]').length > 0);
  const unified = U.unify([
    item('RepoA', '[REC]', 'https://a/rec', { year: 2007 }),
    item('RepoA', '2012', 'https://a/2012', { year: 2009 }),
  ]);
  assert.equal(unified.length, 2);
});

test('trailing number is dropped from the bucket key entirely', () => {
  assert.equal(U.normalizeTitle('Blade Runner 2049'), 'blade runner');
  assert.equal(U.normalizeTitle('Wonder Woman 1984'), 'wonder woman');
  assert.equal(U.normalizeTitle('Inception 2010'), 'inception');
});

// ---------- merging ----------

test('merges same title found in two providers', () => {
  const unified = U.unify([
    item('RepoA', 'Inception', 'https://a/1', { year: 2010 }),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010 }),
  ]);
  assert.equal(unified.length, 1);
  assert.deepEqual(allSources(unified[0]).sort(), ['RepoA', 'RepoB']);
});

test('year-less hit merges with year-full hit of the same title', () => {
  const unified = U.unify([
    item('RepoA', 'Dune', 'https://a/1', { year: 2021 }),
    item('RepoB', 'Dune', 'https://b/2'),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
  assert.equal(unified[0].year, 2021);
});

test('remakes with different years stay separate', () => {
  const unified = U.unify([
    item('RepoA', 'Dune', 'https://a/1995', { year: 1995 }),
    item('RepoA', 'Dune', 'https://a/2021', { year: 2021 }),
  ]);
  assert.equal(unified.length, 2);
});

test('yearless attaches to the largest year cluster', () => {
  const unified = U.unify([
    item('RepoA', 'Dune', 'https://a/2021', { year: 2021 }),
    item('RepoB', 'Dune', 'https://b/2021', { year: 2021 }),
    item('RepoC', 'Dune', 'https://c/1984', { year: 1984 }),
    item('RepoD', 'Dune', 'https://d/null'),
  ]);
  assert.equal(unified.length, 2);
  const shape = unified.map((u) => `${u.year}:${u.sources.length}`).sort();
  assert.deepEqual(shape, ['1984:1', '2021:3']);
});

test('trailing year in title is used for dedup', () => {
  const unified = U.unify([
    item('RepoA', 'Inception (2010)', 'https://a/1'),
    item('RepoB', 'Inception 2010', 'https://b/2'),
    item('RepoC', 'Inception', 'https://c/3', { year: 2010 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 3);
});

test('parenthesized dub qualifiers are ignored for dedup', () => {
  const unified = U.unify([
    item('RepoA', 'Hero (Hindi Dubbed)', 'https://a/1', { year: 2002 }),
    item('RepoB', 'Hero [Bengali]', 'https://b/2', { year: 2002 }),
    item('RepoC', 'Hero', 'https://c/3', { year: 2002 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 3);
});

test('dash-separated dub qualifiers are ignored for dedup', () => {
  const unified = U.unify([
    item('RepoA', 'Hero - Hindi Dubbed', 'https://a/1', { year: 2002 }),
    item('RepoB', 'Hero', 'https://b/2', { year: 2002 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
});

test('movie and tv series share the media bucket and merge (documented)', () => {
  const unified = U.unify([
    item('RepoA', 'Same Name', 'https://a/movie', { year: 2020, type: 'Movie' }),
    item('RepoB', 'Same Name', 'https://b/series', { year: 2020, type: 'TvSeries' }),
  ]);
  assert.equal(unified.length, 1);
});

test('live stream does not merge with a movie', () => {
  const unified = U.unify([
    item('RepoA', 'Gaanbox', 'https://a/movie', { type: 'Movie' }),
    item('RepoA', 'Gaanbox', 'https://a/live', { type: 'Live' }),
  ]);
  assert.equal(unified.length, 2);
});

test('audio bucket survives: music does not merge with a movie', () => {
  const unified = U.unify([
    item('RepoA', 'Soundtrack', 'https://a/movie', { type: 'Movie', year: 2020 }),
    item('RepoA', 'Soundtrack', 'https://a/music', { type: 'Music', year: 2020 }),
  ]);
  assert.equal(unified.length, 2);
});

test('bengali titles from different providers merge into one card', () => {
  const unified = U.unify([
    item('RepoA', 'পুষ্পা: দ্য রাইজ', 'https://a/1', { year: 2021 }),
    item('RepoB', 'পুষ্পা: দ্য রাইজ', 'https://b/2', { year: 2021 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
});

test('distinct bengali titles produce distinct cards', () => {
  const unified = U.unify([
    item('RepoA', 'পুষ্পা', 'https://a/1', { year: 2021 }),
    item('RepoA', 'টুপাক', 'https://a/2', { year: 2021 }),
  ]);
  assert.equal(unified.length, 2);
});

test('same numeric title reported by two providers merges', () => {
  const unified = U.unify([
    item('RepoA', '1917', 'https://a/1917', { year: 2019 }),
    item('RepoB', '1917', 'https://b/1917', { year: 2019 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
});

test('1917 and 2012 render as separate cards', () => {
  const unified = U.unify([
    item('RepoA', '1917', 'https://a/1917', { year: 2019 }),
    item('RepoA', '2012', 'https://a/2012', { year: 2009 }),
  ]);
  assert.equal(unified.length, 2);
  assert.deepEqual(unified.map((u) => u.name).sort(), ['1917', '2012']);
});

test('numeric-ending title reported with and without a year merges', () => {
  const unified = U.unify([
    item('RepoA', 'Wonder Woman 1984', 'https://a/ww', { year: 2020 }),
    item('RepoB', 'Wonder Woman 1984', 'https://b/ww'),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
  assert.equal(unified[0].year, 2020);
});

test('numeric-ending title reported with and without a year merges (Blade Runner)', () => {
  const unified = U.unify([
    item('RepoA', 'Blade Runner 2049', 'https://a/br2049', { year: 2017 }),
    item('RepoB', 'Blade Runner 2049', 'https://b/br2049'),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
  assert.equal(unified[0].year, 2017);
});

test('with no provider years, yearless title attaches to the weak title-year cluster', () => {
  const unified = U.unify([
    item('RepoA', 'Blade Runner 2049', 'https://a/br2049'),
    item('RepoB', 'Blade Runner', 'https://b/br'),
  ]);
  assert.equal(unified.length, 1);
});

test('with no provider years, two weak title-year clusters stay separate', () => {
  const unified = U.unify([
    item('RepoA', 'Dune 1984', 'https://a/dune84'),
    item('RepoB', 'Dune 2021', 'https://b/dune21'),
  ]);
  assert.equal(unified.length, 2);
});

test('provider year beats contradictory title number (Blade Runner 2049 is 2017)', () => {
  const unified = U.unify([
    item('RepoA', 'Blade Runner 2049', 'https://a/br2049', { year: 2017 }),
    item('RepoB', 'Blade Runner 2049', 'https://b/br2049', { year: 2017 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
});

test('Blade Runner and Blade Runner 2049 stay separate even with matching title-year hint', () => {
  const unified = U.unify([
    item('RepoA', 'Blade Runner', 'https://a/br', { year: 1982 }),
    item('RepoB', 'Blade Runner 2049', 'https://b/br2049', { year: 2017 }),
  ]);
  assert.equal(unified.length, 2);
});

test('yearless trailing year still merges (provider gives no year)', () => {
  const unified = U.unify([
    item('RepoA', 'Inception 2010', 'https://a/1'),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].year, 2010);
});

test('bracket year in title dedups (provider gives no year)', () => {
  const unified = U.unify([
    item('RepoA', 'Inception (2010)', 'https://a/1'),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010 }),
  ]);
  assert.equal(unified.length, 1);
  assert.equal(unified[0].sources.length, 2);
  assert.equal(unified[0].year, 2010);
});

// ---------- sources & metadata ----------

test('sources are kept best ranked first and url comes from the best source', () => {
  const unified = U.unify([
    item('RepoA', 'Inception', 'https://a/1', { year: 2010 }),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010 }),
  ]);
  assert.equal(unified[0].url, 'https://a/1');
  assert.equal(unified[0].sources[0].apiName, 'RepoA');
  assert.equal(unified[0].sources.length, 2);
});

test('injected rankSources reorders sources and metadata follows rank order', () => {
  // Simulate a health-aware ranking where RepoB is much more reliable.
  const rankSources = (sources) => [...sources].sort((a, b) => (a.apiName === 'RepoB' ? -1 : 1));
  const unified = U.unify([
    item('RepoA', 'Inception', 'https://a/1', { year: 2010, posterUrl: 'https://img/a.jpg', quality: 'HD' }),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010, posterUrl: 'https://img/b.jpg', quality: 'CAM' }),
  ], { rankSources });
  assert.equal(unified[0].url, 'https://b/2');
  assert.equal(unified[0].sources[0].apiName, 'RepoB');
  assert.equal(unified[0].posterUrl, 'https://img/b.jpg');
  assert.equal(unified[0].quality, 'CAM');
});

test('merged card keeps poster from the highest ranked source that has one', () => {
  const rankSources = (sources) => [...sources].sort((a, b) => (a.apiName === 'RepoB' ? -1 : 1));
  const unified = U.unify([
    item('RepoA', 'Inception', 'https://a/1', { year: 2010, posterUrl: 'https://img/a.jpg' }),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010 }), // no poster
  ], { rankSources });
  assert.equal(unified[0].posterUrl, 'https://img/a.jpg');
});

test('merged card takes the maximum score and duplicate provider+url entries collapse', () => {
  const unified = U.unify([
    item('RepoA', 'Inception', 'https://a/1', { year: 2010, score: 8.1 }),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010, score: 7.4 }),
    item('RepoB', 'Inception', 'https://b/2', { year: 2010, score: 7.4 }), // exact duplicate
  ]);
  assert.equal(unified[0].score, 8.1);
  assert.equal(unified[0].sources.length, 2);
});

// ---------- relevance scoring ----------

test('relevanceScore basics', () => {
  assert.equal(U.relevanceScore('pet kata', 'Pet Kata'), 1000);
  assert.equal(U.relevanceScore('pet kata', 'Pet Kata Shaw'), 850);
  assert.equal(U.relevanceScore('kata', 'Pet Kata Shaw'), 700);
  assert.equal(U.relevanceScore('xyz', 'Pet Kata Shaw'), 0);
  assert.equal(U.relevanceScore('', 'Pet Kata Shaw'), 0);
});

test('exact match outranks shared-token match', () => {
  const unified = U.unify([
    item('RepoA', 'Fast and Furious Hobbs and Shaw', 'https://a/hobbs', { year: 2019 }),
    item('RepoA', 'Pett Kata Shaw', 'https://a/pett', { year: 2024 }),
  ], { query: 'pett kata shaw' });
  assert.equal(unified[0].name, 'Pett Kata Shaw');
});

test('word-bounded prefix outranks infix match', () => {
  const unified = U.unify([
    item('RepoA', 'The Making of Top Gun', 'https://a/making', { year: 1986 }),
    item('RepoA', 'Top Gun: Maverick', 'https://a/maverick', { year: 2022 }),
  ], { query: 'top gun' });
  assert.equal(unified[0].name, 'Top Gun: Maverick');
});

test('full token coverage outranks partial coverage', () => {
  const unified = U.unify([
    item('RepoA', 'Shaw Bros', 'https://a/shaw', { year: 1971 }),
    item('RepoA', 'Pet Kata Shaw Express', 'https://a/pet', { year: 2010 }),
  ], { query: 'pet kata shaw' });
  assert.equal(unified[0].name, 'Pet Kata Shaw Express');
});

test('typo-tolerant match still ranks the right title first', () => {
  const unified = U.unify([
    item('RepoA', 'Completely Different Movie', 'https://a/other', { year: 2019 }),
    item('RepoA', 'Intersteller Adventure', 'https://a/intersteller', { year: 2019 }),
  ], { query: 'interstellar' });
  assert.equal(unified[0].name, 'Intersteller Adventure');
});

test('bengali query ranks bengali title first', () => {
  const unified = U.unify([
    item('RepoA', 'Fast and Furious Hobbs and Shaw', 'https://a/hobbs', { year: 2019 }),
    item('RepoA', 'পেটকাটা শ', 'https://a/pet', { year: 2024 }),
  ], { query: 'পেটকাটা শ' });
  assert.equal(unified[0].name, 'পেটকাটা শ');
  assert.equal(U.relevanceScore('পেটকাটা শ', 'Fast and Furious Hobbs and Shaw'), 0);
});

test('unify sorts by score once (stable among equal scores)', () => {
  const items = [
    item('RepoA', 'Dune', 'https://a/dune', { year: 2021 }),
    item('RepoA', 'Dune Part Two', 'https://a/dune2', { year: 2024 }),
    item('RepoA', 'Dune Part Three', 'https://a/dune3', { year: 2026 }),
  ];
  const first = U.unify(items, { query: 'dune' }).map((u) => u.name);
  const second = U.unify(items, { query: 'dune' }).map((u) => u.name);
  assert.deepEqual(first, second);
  assert.equal(first[0], 'Dune');
});
