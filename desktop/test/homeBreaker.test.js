'use strict';
/**
 * Home circuit breaker: after two failures in a row a provider is skipped for 30 minutes,
 * providers that answered recently are asked first, stale entries are pruned.
 */
const test = require('node:test');
const assert = require('node:assert');
const B = require('../src/renderer/lib/homeBreaker');

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

test('a provider is skipped only after two failures and recovers on success', () => {
  const state = {};
  assert.equal(B.shouldSkip(state, 'p1', NOW), false);
  B.recordFailure(state, 'p1', NOW);
  assert.equal(B.shouldSkip(state, 'p1', NOW + 1000), false);
  B.recordFailure(state, 'p1', NOW + 1000);
  assert.equal(B.shouldSkip(state, 'p1', NOW + 2000), true);
  assert.equal(B.shouldSkip(state, 'p1', NOW + B.COOLDOWN_MS + 2000), false); // cooling down ends

  B.recordSuccess(state, 'p1', NOW);
  assert.equal(state.p1.fails, 0);
  assert.equal(state.p1.until, 0);
  assert.equal(state.p1.lastOk, NOW);
});

test('a success resets the failure count long term', () => {
  const state = {};
  B.recordFailure(state, 'p1', NOW);
  B.recordFailure(state, 'p1', NOW + 1000);
  assert.equal(B.shouldSkip(state, 'p1', NOW + 2000), true);
  B.recordSuccess(state, 'p1', NOW + 3000);
  assert.equal(B.shouldSkip(state, 'p1', NOW + 4000), false);
  B.recordFailure(state, 'p1', NOW + 5000); // counter restarts from zero
  assert.equal(B.shouldSkip(state, 'p1', NOW + 6000), false);
});

test('order() puts providers that answered before first and keeps the rest stable', () => {
  const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const state = {};
  B.recordSuccess(state, 'c', NOW - DAY);
  B.recordSuccess(state, 'a', NOW - DAY);
  const ordered = B.order(items, state, (p) => p.id).map((p) => p.id);
  assert.deepEqual(ordered, ['a', 'c', 'b', 'd']);
});

test('prune() drops entries quiet for more than a week but keeps live ones', () => {
  const state = {
    stale: { fails: 2, lastOk: 0, until: 1 }, // cooled down long ago
    fresh: { fails: 1, lastOk: NOW - DAY, until: 0 },
    hot: { fails: 2, lastOk: 0, until: NOW + 1000 }, // still cooling down
  };
  B.prune(state, NOW);
  assert.deepEqual(Object.keys(state).sort(), ['fresh', 'hot']);
});

test('breaker state round-trips through JSON (localStorage payload)', () => {
  const state = {};
  B.recordFailure(state, 'p1', NOW);
  B.recordFailure(state, 'p2', NOW);
  B.recordFailure(state, 'p2', NOW + 1);
  const revived = JSON.parse(JSON.stringify(state));
  assert.equal(B.shouldSkip(revived, 'p1', NOW + 2), false);
  assert.equal(B.shouldSkip(revived, 'p2', NOW + 2), true);
  assert.equal(state.p2.until, NOW + 1 + B.COOLDOWN_MS);
});

test('corrupt entries left in localStorage are sanitised instead of crashing', () => {
  const state = {
    junk: null,
    weird: 'nope',
    arr: [1, 2],
    ok: { fails: '3', lastOk: '0', until: '0' }, // numeric strings are coerced, never trusted blindly
  };
  assert.equal(B.shouldSkip(state, 'junk', NOW), false);
  assert.doesNotThrow(() => B.recordFailure(state, 'junk', NOW));
  assert.equal(state.junk.fails, 1);
  assert.doesNotThrow(() => B.recordFailure(state, 'ok', NOW));
  assert.equal(state.ok.fails, 4);
  assert.doesNotThrow(() => B.order([{ id: 'ok' }], state, (p) => p.id));
  assert.doesNotThrow(() => B.prune(state, NOW));
});
