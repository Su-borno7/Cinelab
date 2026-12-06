'use strict';
/**
 * Unit tests for the built-in catalogue helpers (no network involved).
 */
const test = require('node:test');
const assert = require('node:assert');

const { ExtensionManager } = require('../src/main/extensions');

function fakeState(initial = []) {
  const store = new Map(initial.map((r) => [r.url, r]));
  return {
    repoList: () => [...store.values()].sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0)),
    repoAdd: (repo) => { store.set(repo.url, Object.assign({ addedAt: Date.now(), enabled: true }, repo)); },
    repoRemove: (url) => store.delete(url),
    stored: () => [...store.values()],
  };
}

test('catalog() returns verified entries first and keeps 40 unique repos', () => {
  const catalog = ExtensionManager.catalog();
  assert.equal(catalog.length, 40);
  assert.equal(new Set(catalog.map((s) => s.url)).size, 40);
  assert.equal(catalog[0].verified, true, 'verified entry must sort first');
  for (const source of catalog) {
    assert.equal(typeof source.url, 'string');
    assert.equal(typeof source.name, 'string');
    assert.ok(source.name.length > 0, 'catalogue entries carry a display name');
  }
  assert.equal(catalog.filter((s) => s.verified).length, 1, 'only recloudstream/extensions is verified');
});

test('addCatalogueAll() offline-adds every catalogue repo and skips duplicates', () => {
  const state = fakeState();
  const manager = new ExtensionManager({ state, pluginsDir: '/tmp/cinelab-test-plugins', onChange: () => {}, getSettings: () => ({}) });
  const first = manager.addCatalogueAll();
  assert.equal(first.total, 40);
  assert.equal(first.added, 40);
  assert.equal(first.skipped, 0);
  assert.equal(state.stored().length, 40);
  const verified = state.stored().find((r) => r.url.includes('recloudstream/extensions'));
  assert.equal(verified.name, 'recloudstream/extensions');
  assert.equal(verified.enabled, true);

  const second = manager.addCatalogueAll();
  assert.equal(second.added, 0);
  assert.equal(second.skipped, 40);
});
