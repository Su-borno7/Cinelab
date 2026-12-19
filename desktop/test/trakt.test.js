'use strict';
/**
 * Trakt token refresh tests — a transient network/service failure must NOT
 * delete the stored refresh token (that used to sign the user out). Only a
 * definitive auth rejection (4xx, except 408/429) drops it.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { AppState } = require('../src/main/store');
const trakt = require('../src/main/trakt');

const TOKEN_KEY = 'traktOauth';

function tmpState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-trakt-'));
  const state = new AppState(dir);
  state.setSettings({ traktClientId: 'test-client-id', traktClientSecret: 'test-client-secret' });
  return state;
}

function seedExpiredTokens(state) {
  state.setSecret(TOKEN_KEY, {
    access_token: 'expired-access-token',
    refresh_token: 'refresh-token-1',
    scope: 'public',
    createdAt: Date.now() - 90 * 24 * 3600 * 1000,
    expiresAt: Date.now() - 1000, // already expired → refresh path runs
  });
}

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function withFetch(t, impl) {
  const old = global.fetch;
  global.fetch = impl;
  t.after(() => { global.fetch = old; });
}

test('a network failure during refresh keeps the refresh token', async (t) => {
  const state = tmpState();
  seedExpiredTokens(state);
  withFetch(t, async () => { throw new Error('network unavailable'); });
  const token = await trakt._internal.freshAccessToken(state);
  assert.equal(token, null);
  const stored = state.getSecret(TOKEN_KEY, null);
  assert.ok(stored && stored.refresh_token === 'refresh-token-1', 'refresh token must survive a transient failure');
});

test('a 5xx response during refresh keeps the refresh token', async (t) => {
  const state = tmpState();
  seedExpiredTokens(state);
  withFetch(t, async () => jsonResponse({ error: 'boom' }, 500));
  const token = await trakt._internal.freshAccessToken(state);
  assert.equal(token, null);
  const stored = state.getSecret(TOKEN_KEY, null);
  assert.ok(stored && stored.refresh_token === 'refresh-token-1', 'refresh token must survive a server failure');
});

test('a definitive 4xx auth rejection drops the dead refresh token', async (t) => {
  const state = tmpState();
  seedExpiredTokens(state);
  withFetch(t, async () => jsonResponse({ error: 'invalid_grant' }, 400));
  const token = await trakt._internal.freshAccessToken(state);
  assert.equal(token, null);
  assert.equal(state.getSecret(TOKEN_KEY, null), null, 'a definitively rejected refresh token must be deleted');
});

test('a 429 rate limit keeps the refresh token', async (t) => {
  const state = tmpState();
  seedExpiredTokens(state);
  withFetch(t, async () => jsonResponse({ error: 'rate limited' }, 429));
  const token = await trakt._internal.freshAccessToken(state);
  assert.equal(token, null);
  assert.ok(state.getSecret(TOKEN_KEY, null), 'throttling must not sign the user out');
});

test('a 200 without a usable token body keeps the refresh token', async (t) => {
  const state = tmpState();
  seedExpiredTokens(state);
  withFetch(t, async () => jsonResponse({ unexpected: true }, 200));
  const token = await trakt._internal.freshAccessToken(state);
  assert.equal(token, null);
  assert.ok(state.getSecret(TOKEN_KEY, null), 'an unusable 2xx payload must not sign the user out');
});

test('a successful refresh rotates and persists the new token pair', async (t) => {
  const state = tmpState();
  seedExpiredTokens(state);
  withFetch(t, async () => jsonResponse({
    access_token: 'fresh-access-token',
    refresh_token: 'refresh-token-2',
    expires_in: 7776000,
    created_at: Math.floor(Date.now() / 1000),
    scope: 'public',
  }, 200));
  const token = await trakt._internal.freshAccessToken(state);
  assert.equal(token, 'fresh-access-token');
  const stored = state.getSecret(TOKEN_KEY, null);
  assert.equal(stored.access_token, 'fresh-access-token');
  assert.equal(stored.refresh_token, 'refresh-token-2');
});

test('the loser of a concurrent refresh does not delete the rotated token pair', async (t) => {
  const state = tmpState();
  seedExpiredTokens(state);
  let n = 0;
  withFetch(t, async () => {
    n += 1;
    const call = n;
    // The first in-flight refresh wins the race and rotates the pair;
    // the second discovers it too late and gets rejected for the OLD token.
    await new Promise((r) => setTimeout(r, call === 1 ? 10 : 30));
    if (call === 1) {
      return jsonResponse({
        access_token: 'fresh-access-token',
        refresh_token: 'refresh-token-2',
        expires_in: 7776000,
        created_at: Math.floor(Date.now() / 1000),
        scope: 'public',
      }, 200);
    }
    const err = new Error('invalid_grant');
    err.status = 400; // what postJson raises for a definitive 4xx
    throw err;
  });
  const [winner, loser] = await Promise.all([
    trakt._internal.freshAccessToken(state),
    trakt._internal.freshAccessToken(state),
  ]);
  assert.equal(winner, 'fresh-access-token');
  assert.equal(loser, null);
  const stored = state.getSecret(TOKEN_KEY, null);
  assert.ok(stored && stored.refresh_token === 'refresh-token-2', 'the rotated pair must survive the losing request');
});
