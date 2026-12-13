'use strict';
/**
 * Automatic source-fallback selection — port of the Android SourceFallbackTest,
 * including the A→B→A ping-pong termination cases.
 */
const test = require('node:test');
const assert = require('node:assert');

const { nextSource } = require('../src/renderer/lib/sourceFallback');

const src = (apiName, url) => ({ apiName, url: url || `https://example/${apiName}`, name: 'Title', year: 2020, quality: 'HD' });
const a = src('RepoA');
const b = src('RepoB');
const c = src('RepoC');
const all = [a, b, c];

test('returns first untried source in ranked order', () => {
  assert.equal(nextSource(all, 'RepoA', new Set()).apiName, 'RepoB');
});

test('skips everything already tried and the current source', () => {
  assert.equal(nextSource(all, 'RepoB', new Set(['RepoA'])).apiName, 'RepoC');
});

test('continues to an untried source instead of looping back', () => {
  // Player was on RepoA (burned), fell back to RepoB; asking again must yield RepoC.
  assert.equal(nextSource(all, 'RepoB', new Set(['RepoA', 'RepoB'])).apiName, 'RepoC');
});

test('returns null when only skipped sources remain (A↔B loop terminates)', () => {
  assert.equal(nextSource([a, b], 'RepoB', new Set(['RepoA', 'RepoB'])), null);
});

test('returns null when every source is exhausted', () => {
  assert.equal(nextSource(all, 'RepoC', new Set(['RepoA', 'RepoB', 'RepoC'])), null);
});

test('current source is excluded even if never added to the tried set', () => {
  assert.equal(nextSource([a], 'RepoA', new Set()), null);
});

test('missing source list returns null instead of crashing', () => {
  assert.equal(nextSource(null, 'RepoA', new Set()), null);
  assert.equal(nextSource(undefined, 'RepoA', undefined), null);
});

test('array tried-set is accepted as well as a Set', () => {
  assert.equal(nextSource(all, 'RepoA', ['RepoB']).apiName, 'RepoC');
});

test('ranked order among untried candidates is preserved', () => {
  const next = nextSource(all, 'RepoA', new Set(['RepoB']));
  assert.equal(next, c);
});
