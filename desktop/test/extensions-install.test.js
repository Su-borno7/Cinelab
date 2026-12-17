'use strict';
/**
 * Extension installs must resolve the download URL and metadata from the
 * repository manifest — never from the caller — and everything the manifest
 * references must be HTTPS. Network is stubbed with a routing fetch.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { ExtensionManager, assertHttpsUrl } = require('../src/main/extensions');

const REPO_URL = 'https://repo.test/repo.json';
const LIST_URL = 'https://repo.test/list.json';
const GOOD_PLUGIN_URL = 'https://cdn.test/ext.cs3';
const CS3_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5]);

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function fakeState() {
  const repos = new Map([[REPO_URL, { url: REPO_URL, name: 'Test Repo', enabled: true, addedAt: 1 }]]);
  const plugins = new Map();
  return {
    repoList: () => [...repos.values()],
    repoAdd: () => {},
    repoRemove: () => {},
    repoSetEnabled: () => {},
    pluginList: () => [...plugins.values()],
    pluginGet: (id) => plugins.get(id) || null,
    pluginSet: (p) => { plugins.set(p.id, p); return p; },
    pluginRemove: (id) => plugins.delete(id),
    pluginSetEnabled: () => {},
    plugins,
  };
}

function manifestWith(pluginLists) {
  return { name: 'Test Repo', manifestVersion: 1, pluginLists };
}

function listWith(items) {
  return items;
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}

function installRouter(overrides = {}) {
  const requested = [];
  const routes = {
    [REPO_URL]: () => jsonResponse(overrides.manifest || manifestWith([LIST_URL])),
    [LIST_URL]: () => jsonResponse(listWith(overrides.list || [{
      url: GOOD_PLUGIN_URL, name: 'Ext', internalName: 'ext', version: 7, apiVersion: 1,
      status: 1, fileHash: 'sha256-' + sha256Hex(CS3_BYTES),
    }])),
    [GOOD_PLUGIN_URL]: () => new Response(CS3_BYTES, { status: 200 }),
    ...(overrides.routes || {}),
  };
  const fetchImpl = async (url) => {
    const key = String(url);
    requested.push(key);
    const handler = routes[key];
    if (!handler) throw new Error(`Unexpected fetch: ${key}`);
    return handler();
  };
  return { fetchImpl, requested };
}

function withStubbedFetch(t, fetchImpl) {
  const original = global.fetch;
  global.fetch = fetchImpl;
  t.after(() => { global.fetch = original; });
}

function tmpPluginsDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-ext-test-'));
}

test('assertHttpsUrl accepts https and rejects http/file/etc.', () => {
  assert.equal(assertHttpsUrl('https://ok.test/x.cs3'), 'https://ok.test/x.cs3');
  for (const bad of ['http://insecure.test/x.cs3', 'file:///etc/passwd', 'ftp://x.test/y', 'notaurl', '']) {
    assert.throws(() => assertHttpsUrl(bad), /non-HTTPS|Invalid/i, bad);
  }
});

test('install resolves the download URL from the manifest, not the caller', async (t) => {
  const { fetchImpl, requested } = installRouter();
  withStubbedFetch(t, fetchImpl);
  const state = fakeState();
  const manager = new ExtensionManager({ state, pluginsDir: tmpPluginsDir(), onChange: () => {}, getSettings: () => ({}) });

  // Caller claims the plugin lives at an evil URL; must be ignored entirely.
  const record = await manager.install({ internalName: 'ext', url: 'https://evil.test/x.cs3', name: 'Evil' }, REPO_URL);

  assert.equal(requested.includes(GOOD_PLUGIN_URL), true, 'manifest URL must be fetched');
  assert.equal(requested.some((u) => u.startsWith('https://evil.test')), false, 'caller URL must never be fetched');
  assert.equal(record.version, 7, 'metadata comes from the manifest');
  assert.equal(record.fileSize, CS3_BYTES.length);
  assert.equal(fs.existsSync(record.filePath), true);
});

test('install of a plugin absent from the manifest is refused before any download', async (t) => {
  const { fetchImpl, requested } = installRouter();
  withStubbedFetch(t, fetchImpl);
  const state = fakeState();
  const manager = new ExtensionManager({ state, pluginsDir: tmpPluginsDir(), onChange: () => {}, getSettings: () => ({}) });

  await assert.rejects(
    () => manager.install({ internalName: 'ghost', url: GOOD_PLUGIN_URL, name: 'Ghost' }, REPO_URL),
    /not found/i,
  );
  assert.equal(requested.includes(GOOD_PLUGIN_URL), false, 'no download may happen for an unlisted plugin');
});

test('non-HTTPS plugin URLs in the manifest are filtered out and never fetched', async (t) => {
  const { fetchImpl, requested } = installRouter({
    list: [{ url: 'http://insecure.test/ext.cs3', name: 'Ext', internalName: 'ext', version: 1, apiVersion: 1, status: 1 }],
  });
  withStubbedFetch(t, fetchImpl);
  const state = fakeState();
  const manager = new ExtensionManager({ state, pluginsDir: tmpPluginsDir(), onChange: () => {}, getSettings: () => ({}) });

  await assert.rejects(() => manager.install({ internalName: 'ext' }, REPO_URL), /not found/i);
  assert.equal(requested.some((u) => u.startsWith('http://insecure.test')), false);
});

test('non-HTTPS plugin list URLs in the manifest are dropped before fetching', async (t) => {
  const { fetchImpl, requested } = installRouter({
    manifest: manifestWith(['http://insecure.test/list.json', LIST_URL]),
  });
  withStubbedFetch(t, fetchImpl);
  const state = fakeState();
  const manager = new ExtensionManager({ state, pluginsDir: tmpPluginsDir(), onChange: () => {}, getSettings: () => ({}) });

  const repo = await manager.fetchRepository(REPO_URL, { bypassCache: true });
  assert.deepEqual(repo.pluginLists, [LIST_URL]);

  const record = await manager.install({ internalName: 'ext' }, REPO_URL);
  assert.equal(requested.includes('http://insecure.test/list.json'), false, 'insecure list must never be fetched');
  assert.equal(record.internalName, 'ext');
});

test('hash mismatch against the manifest fileHash still refuses to install', async (t) => {
  const { fetchImpl } = installRouter({
    list: [{
      url: GOOD_PLUGIN_URL, name: 'Ext', internalName: 'ext', version: 1, apiVersion: 1,
      status: 1, fileHash: 'sha256-' + '0'.repeat(64),
    }],
  });
  withStubbedFetch(t, fetchImpl);
  const state = fakeState();
  const pluginsDir = tmpPluginsDir();
  const manager = new ExtensionManager({ state, pluginsDir, onChange: () => {}, getSettings: () => ({}) });

  await assert.rejects(() => manager.install({ internalName: 'ext' }, REPO_URL), /hash mismatch/i);
});

test('reinstalling an already-installed plugin preserves its disabled state', async (t) => {
  const { fetchImpl } = installRouter();
  withStubbedFetch(t, fetchImpl);
  const state = fakeState();
  const pluginsDir = tmpPluginsDir();
  const manager = new ExtensionManager({ state, pluginsDir, onChange: () => {}, getSettings: () => ({}) });

  const record = await manager.install({ internalName: 'ext' }, REPO_URL);
  assert.equal(record.enabled, true, 'fresh installs are enabled');
  state.plugins.get(record.id).enabled = false; // user turned it off

  const again = await manager.install({ internalName: 'ext' }, REPO_URL);
  assert.equal(again.enabled, false, 'a reinstall/update must not silently re-enable a disabled plugin');
});
