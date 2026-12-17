'use strict';
/**
 * installAll(repoUrl) — the per-repository "Download all" batch.
 * Desktop semantics (chosen by the user): every listed extension is
 * (re)installed, including ones already installed. A single failure must not
 * abort the batch. The manifest is fetched fresh and each download still goes
 * through HTTPS + hash verification.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const { ExtensionManager } = require('../src/main/extensions');

const REPO_URL = 'https://repo.test/repo.json';
const LIST_URL = 'https://repo.test/list.json';
const A_URL = 'https://cdn.test/a.cs3';
const B_URL = 'https://cdn.test/b.cs3';
const A_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xaa, 1]);
const B_BYTES = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xbb, 2]);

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

function listWith(items) {
  return items;
}

function pluginEntry(url, name, internalName, version, bytes) {
  return {
    url, name, internalName, version, apiVersion: 1, status: 1,
    fileHash: 'sha256-' + sha256Hex(bytes),
  };
}

function jsonResponse(value) {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}

function makeRoutes(overrides = {}) {
  const requested = [];
  const routes = {
    [REPO_URL]: () => jsonResponse({ name: 'Test Repo', manifestVersion: 1, pluginLists: [LIST_URL] }),
    [LIST_URL]: () => jsonResponse(listWith(overrides.list || [
      pluginEntry(A_URL, 'ExtA', 'extA', 2, A_BYTES),
      pluginEntry(B_URL, 'ExtB', 'extB', 3, B_BYTES),
    ])),
    [A_URL]: () => new Response(A_BYTES, { status: 200 }),
    [B_URL]: () => new Response(B_BYTES, { status: 200 }),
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
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-installall-test-'));
}

function makeManager(t, overrides = {}, hooks = {}) {
  const { fetchImpl, requested } = makeRoutes(overrides);
  withStubbedFetch(t, fetchImpl);
  const state = fakeState();
  const events = [];
  const manager = new ExtensionManager({
    state,
    pluginsDir: tmpPluginsDir(),
    onChange: (name) => events.push(name),
    getSettings: () => ({}),
  });
  return { manager, state, requested, events };
}

test('installAll (re)installs every listed extension, including already-installed ones', async (t) => {
  const { manager, state, requested } = makeManager(t);

  // A is already installed — a plain "skip installed" batch would not refetch it.
  await manager.install({ internalName: 'extA', name: 'ExtA' }, REPO_URL);
  requested.length = 0;

  const result = await manager.installAll(REPO_URL);

  assert.equal(result.total, 2);
  assert.equal(result.installed, 2);
  assert.deepEqual(result.failed, []);
  assert.ok(requested.includes(A_URL), 'already-installed extension must be re-downloaded (everything semantics)');
  assert.ok(requested.includes(B_URL));
  assert.equal(state.plugins.get('extA').version, 2);
  assert.equal(state.plugins.get('extB').version, 3);
  assert.ok(fs.existsSync(state.plugins.get('extA').filePath));
  assert.ok(fs.existsSync(state.plugins.get('extB').filePath));
});

test('onlyMissing installs just the extensions not yet installed', async (t) => {
  const { manager, state, requested } = makeManager(t);

  // extA already installed — a missing-only batch must NOT refetch it.
  await manager.install({ internalName: 'extA', name: 'ExtA' }, REPO_URL);
  requested.length = 0;

  const result = await manager.installAll(REPO_URL, { onlyMissing: true });

  assert.equal(result.total, 1);
  assert.equal(result.installed, 1);
  assert.deepEqual(result.failed, []);
  assert.ok(!requested.includes(A_URL), 'installed extension is not re-downloaded');
  assert.ok(requested.includes(B_URL), 'missing extension is installed');
  assert.equal(state.plugins.get('extB').version, 3);
});

test('a failing extension does not abort the batch and is reported by name', async (t) => {
  const { manager, requested } = makeManager(t, {
    routes: { [A_URL]: () => new Response('nope', { status: 404 }) },
  });

  const result = await manager.installAll(REPO_URL);

  assert.equal(result.total, 2);
  assert.equal(result.installed, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].name, 'ExtA');
  assert.ok(requested.includes(B_URL), 'the good extension must still be installed after the failure');
});

test('hash mismatch marks that extension failed but the batch continues', async (t) => {
  const goodB = pluginEntry(B_URL, 'ExtB', 'extB', 3, B_BYTES);
  const badA = { ...pluginEntry(A_URL, 'ExtA', 'extA', 2, A_BYTES), fileHash: 'sha256-' + '0'.repeat(64) };
  const { manager } = makeManager(t, { list: [badA, goodB] });

  const result = await manager.installAll(REPO_URL);

  assert.equal(result.installed, 1);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].name, 'ExtA');
  assert.ok(manager.state.plugins.get('extB'));
  assert.equal(manager.state.plugins.get('extA'), undefined);
});

test('onProgress fires once per attempt and onChange("plugins") fires exactly once', async (t) => {
  const { manager, events } = makeManager(t, {
    routes: { [A_URL]: () => new Response('nope', { status: 500 }) },
  });

  const progress = [];
  const result = await manager.installAll(REPO_URL, { onProgress: (p) => progress.push(p) });

  assert.equal(result.total, 2);
  assert.deepEqual(progress.map((p) => p.done), [1, 2]);
  assert.deepEqual(progress.map((p) => p.total), [2, 2]);
  assert.ok(progress.every((p) => p.repoUrl === REPO_URL));
  assert.equal(events.filter((name) => name === 'plugins').length, 1, 'single batch notification');
});

test('a repo whose manifest fetch fails rejects without installing anything', async (t) => {
  const { manager, requested } = makeManager(t, {
    routes: { [REPO_URL]: () => new Response('nope', { status: 500 }) },
  });

  await assert.rejects(() => manager.installAll(REPO_URL));
  assert.equal(requested.includes(A_URL), false);
  assert.equal(requested.includes(B_URL), false);
});

test('empty repository returns zeros and never notifies', async (t) => {
  const { manager, events } = makeManager(t, { list: [] });

  const progress = [];
  const result = await manager.installAll(REPO_URL, { onProgress: (p) => progress.push(p) });

  assert.deepEqual(result, { total: 0, installed: 0, failed: [] });
  assert.equal(progress.length, 0);
  assert.equal(events.filter((name) => name === 'plugins').length, 0);
});

test('a bogus repoUrl is rejected before any network access', async () => {
  const { fetchImpl, requested } = makeRoutes();
  const original = global.fetch;
  global.fetch = fetchImpl;
  try {
    const { ExtensionManager: EM } = require('../src/main/extensions');
    const state = fakeState();
    const manager = new EM({ state, pluginsDir: tmpPluginsDir(), onChange: () => {}, getSettings: () => ({}) });
    await assert.rejects(() => manager.installAll(''), /Invalid repository URL/);
    await assert.rejects(() => manager.installAll(42), /Invalid repository URL/);
    assert.deepEqual(requested, []);
  } finally {
    global.fetch = original;
  }
});
