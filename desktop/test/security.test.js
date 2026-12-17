'use strict';
/**
 * Review hardening tests — settings allowlist, public settings payload, and
 * prototype-safe map keys across the stores.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { AppState, toPublicSettings, isUnsafeKey, DEFAULT_SETTINGS } = require('../src/main/store');

function tempState() {
  return new AppState(fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-sec-')));
}

test('settings:get payload (toPublicSettings) contains no personal credentials', () => {
  const state = tempState();
  state.setSettings({
    tmdbApiKey: 'tmdb-secret',
    animeSkipClientId: 'skip-secret',
    traktClientId: 'trakt-id',
    traktClientSecret: 'trakt-secret',
    openSubtitlesApiKey: 'os-secret',
    theme: 'noir',
  });
  const pub = toPublicSettings(state.getSettings());
  assert.equal(pub.tmdbApiKey, undefined);
  assert.equal(pub.animeSkipClientId, undefined);
  assert.equal(pub.traktClientId, undefined);
  assert.equal(pub.traktClientSecret, undefined);
  assert.equal(pub.openSubtitlesApiKey, undefined);
  assert.deepEqual({ ...pub.secretSet }, { tmdbApiKey: true, animeSkipClientId: true, traktClientId: true, traktClientSecret: true, openSubtitlesApiKey: true });
  assert.equal(pub.theme, 'noir', 'non-sensitive settings survive');
});

test('toPublicSettings marks unset secrets as not-set', () => {
  const state = tempState();
  const pub = toPublicSettings(state.getSettings());
  assert.equal(pub.secretSet.tmdbApiKey, false);
  assert.equal(pub.secretSet.traktClientSecret, false);
  assert.equal(pub.secretSet.openSubtitlesApiKey, false);
});

test('setSettings accepts only known keys and drops unknown/prototype keys', () => {
  const state = tempState();
  const merged = state.setSettings({
    theme: 'linen',
    totallyNotASetting: 'nope',
    __proto__: { polluted: 'yes' },
    constructor: 'nope',
    prototype: 'nope',
  });
  assert.equal(merged.theme, 'linen');
  assert.equal(merged.totallyNotASetting, undefined);
  assert.equal({}.polluted, undefined, 'global prototype must stay clean');
  const reloaded = state.getSettings();
  assert.equal(reloaded.totallyNotASetting, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(reloaded, '__proto__'), false);
});

test('setSettings with a non-object-ish patch does not throw', () => {
  const state = tempState();
  const merged = state.setSettings(null);
  assert.equal(merged.theme, DEFAULT_SETTINGS.theme);
  assert.equal(state.setSettings(undefined).theme, DEFAULT_SETTINGS.theme);
});

test('prototype-safe keys: library/progress/repos/plugins reject dangerous keys', () => {
  const state = tempState();
  // library
  assert.equal(state.libraryUpsert({ key: '__proto__', name: 'x' }), null);
  assert.equal(state.libraryUpsert({ key: 'constructor', name: 'x' }), null);
  assert.equal(state.libraryGet('__proto__'), null);
  state.libraryRemove('__proto__');
  assert.equal({}.polluted, undefined);
  // progress
  assert.equal(state.progressSet('__proto__', 1, 2), null);
  assert.equal(state.progressGet('__proto__'), null);
  state.progressClear('__proto__');
  // repos
  assert.equal(state.repoAdd({ url: '__proto__' }), null);
  state.repoRemove('__proto__');
  state.repoSetEnabled('__proto__', true);
  // plugins
  assert.equal(state.pluginSet({ id: '__proto__' }), null);
  assert.equal(state.pluginGet('__proto__'), null);
  state.pluginRemove('__proto__');
  state.pluginSetEnabled('__proto__', true);
  // control: a normal entry still works everywhere
  const entry = state.libraryUpsert({ key: 'provider:https://example.com/movie', name: 'Fine' });
  assert.equal(entry.name, 'Fine');
  assert.equal(state.libraryGet('provider:https://example.com/movie').name, 'Fine');
});

test('library data round-trips through disk without prototype keys', () => {
  const state = tempState();
  state.libraryUpsert({ key: 'ok', name: 'ok-entry' });
  state.progressSet('ok', 1000, 5000);
  const dir = state.dir;
  const reloaded = new AppState(path.dirname(dir));
  assert.equal(reloaded.libraryGet('ok').name, 'ok-entry');
  assert.equal(reloaded.progressGet('ok').positionMs, 1000);
});

test('isUnsafeKey identifies the dangerous trio only', () => {
  assert.equal(isUnsafeKey('__proto__'), true);
  assert.equal(isUnsafeKey('prototype'), true);
  assert.equal(isUnsafeKey('constructor'), true);
  assert.equal(isUnsafeKey('constructors'), false);
  assert.equal(isUnsafeKey('ok'), false);
  assert.equal(isUnsafeKey(''), false);
});

test('a store file crafted with own __proto__ JSON parses inertly', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-sec-'));
  const storeDir = path.join(dir, 'store');
  fs.mkdirSync(storeDir, { recursive: true });
  fs.writeFileSync(path.join(storeDir, 'library.json'), '{"__proto__": {"polluted": "yes"}, "keep": {"key": "keep"}}');
  const state = new AppState(dir);
  assert.equal({}.polluted, undefined);
  assert.equal(state.libraryGet('__proto__'), null, 'unsafe key is dropped at load, not merely ignored at read');
  assert.deepEqual(Object.keys(state.library.data), ['keep']);
});

test('libraryUpsert strips prototype-polluting keys from the payload', () => {
  const state = tempState();
  const payload = JSON.parse('{"key":"anime:1","title":"Title","__proto__":{"polluted":"yes"},"constructor":"x","prototype":"y"}');
  state.libraryUpsert(payload);
  const entry = state.libraryGet('anime:1');
  assert.equal(entry.title, 'Title');
  assert.equal(Object.prototype.hasOwnProperty.call(entry, '__proto__'), false);
  assert.equal({}.polluted, undefined, 'global prototype must stay clean');
  // nested payloads too
  state.libraryUpsert(JSON.parse('{"key":"anime:9","nested":{"__proto__":{"polluted":"yes"},"ok":1},"list":[{"constructor":{"x":1},"keep":true}]}'));
  const nested = state.libraryGet('anime:9');
  assert.equal(nested.nested.ok, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(nested.nested, '__proto__'), false);
  assert.equal(nested.list[0].keep, true);
  assert.equal(Object.prototype.hasOwnProperty.call(nested.list[0], 'constructor'), false);
  assert.equal({}.polluted, undefined);
  // A pre-existing polluted-ish record gets sanitised on the next write too
  state.library.data['anime:2'] = JSON.parse('{"key":"anime:2","__proto__":{"polluted":"yes"}}');
  state.libraryUpsert({ key: 'anime:2', title: 'New' });
  const healed = state.libraryGet('anime:2');
  assert.equal(healed.title, 'New');
  assert.equal(Object.getPrototypeOf(healed), Object.prototype, 'stored entry must be a plain object');
});
