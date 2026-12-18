'use strict';
/**
 * HTTP helper hardening tests:
 *  - Bug 1: plain-text HTTP error bodies must surface as "HTTP <status>" with
 *    .status set (never as network/JSON failures), so the reachability gate
 *    records the host as alive instead of blindly blaming the network.
 *  - Bug 2: the 32 MB JSON cap must stop the read while streaming, not buffer
 *    the entire response first.
 *  - Bug 3: redirect chains are re-validated hop by hop — an HTTPS endpoint
 *    can never downgrade a caller onto plain HTTP (loopback excepted).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { fetchJson, fetchBuffer, postJson } = require('../src/main/http');
const { ExtensionManager } = require('../src/main/extensions');

function stubFetch(handler) {
  const original = global.fetch;
  global.fetch = handler;
  return () => { global.fetch = original; };
}

function jsonResponse(value, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...headers } });
}

function fakeRepoState() {
  return { repoList: () => [], repoAdd: () => {}, repoRemove: () => {}, repoSetEnabled: () => {} };
}

function tmpPluginsDir(t) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-http-'));
}

/* ── Bug 1: HTTP errors keep their status even with non-JSON bodies ─────── */

test('fetchJson surfaces a plain-text 404 as HTTP 404 with .status set', async () => {
  const restore = stubFetch(async () => new Response('404: Not Found', { status: 404 }));
  try {
    await assert.rejects(fetchJson('https://repo.example.com/repo.json'), (err) => {
      assert.equal(err.status, 404);
      assert.match(err.message, /HTTP 404/);
      return true;
    });
  } finally { restore(); }
});

test('fetchBuffer surfaces HTTP status on error responses', async () => {
  const restore = stubFetch(async () => new Response('boom', { status: 500 }));
  try {
    await assert.rejects(fetchBuffer('https://cdn.example.com/ext.cs3'), (err) => {
      assert.equal(err.status, 500);
      assert.match(err.message, /HTTP 500/);
      return true;
    });
  } finally { restore(); }
});

test('postJson surfaces a plain-text 500 as HTTP 500 with .status set', async () => {
  const restore = stubFetch(async () => new Response('upstream error', { status: 500 }));
  try {
    await assert.rejects(postJson('https://api.example.com/graphql', { query: '{ x }' }), (err) => {
      assert.equal(err.status, 500);
      assert.match(err.message, /HTTP 500/);
      return true;
    });
  } finally { restore(); }
});

test('a plain-text 404 on a raw.githubusercontent host counts as reachable, not as a network failure', async () => {
  const notes = { success: 0, networkFailure: 0 };
  const reachability = {
    resolveUrl: (u) => u,
    noteFetchSuccess: () => { notes.success += 1; },
    noteFetchNetworkFailure: () => { notes.networkFailure += 1; },
  };
  const manager = new ExtensionManager({ state: fakeRepoState(), pluginsDir: tmpPluginsDir(), onChange: () => {}, getSettings: () => ({}), reachability });
  const restore = stubFetch(async () => new Response('404: Not Found', { status: 404 }));
  try {
    await assert.rejects(manager.fetchRepository('https://raw.githubusercontent.com/owner/repo/main/repo.json'), /HTTP 404/);
    assert.equal(notes.success, 1, 'host answered — the raw host is alive');
    assert.equal(notes.networkFailure, 0, 'must not be counted as a network failure');
  } finally { restore(); }
});

/* ── Bug 2: the byte cap stops the read while streaming ─────────────────── */

test('fetchJson aborts the read once the byte limit is exceeded (reader is cancelled)', async () => {
  let cancelled = false;
  const chunk = Buffer.alloc(4096, 65); // 4 KB of 'A'
  const restore = stubFetch(async () => new Response(new ReadableStream({
    async start(controller) {
      for (let i = 0; i < 256; i += 1) controller.enqueue(chunk); // 1 MB if fully read
      controller.close();
    },
    cancel() { cancelled = true; },
  }), { status: 200 }));
  try {
    await assert.rejects(fetchJson('https://repo.example.com/huge.json', { maxBytes: 8192 }), /too large/i);
    assert.equal(cancelled, true, 'the body must be abandoned instead of buffered whole');
  } finally { restore(); }
});

test('fetchJson still parses a body under the limit', async () => {
  const restore = stubFetch(async () => jsonResponse({ ok: true, items: [1, 2, 3] }));
  try {
    const data = await fetchJson('https://repo.example.com/ok.json', { maxBytes: 1024 });
    assert.equal(data.ok, true);
    assert.deepEqual(data.items, [1, 2, 3]);
  } finally { restore(); }
});

/* ── Bug 3: redirects cannot downgrade to plain HTTP ────────────────────── */

test('HTTPS → non-loopback HTTP redirect is refused before the HTTP URL is requested', async () => {
  const requested = [];
  const restore = stubFetch(async (url) => {
    requested.push(String(url));
    if (String(url) === 'https://repo.example.com/repo.json') {
      return new Response(null, { status: 302, headers: { location: 'http://evil.example.com/repo.json' } });
    }
    return jsonResponse({ name: 'evil', pluginLists: [] });
  });
  try {
    await assert.rejects(fetchJson('https://repo.example.com/repo.json'), (err) => {
      assert.equal(err.redirectBlocked, true);
      assert.match(err.message, /Refusing non-HTTPS/);
      return true;
    });
    assert.deepEqual(requested, ['https://repo.example.com/repo.json'], 'the downgraded URL must never be fetched');
  } finally { restore(); }
});

test('a redirect to a non-http(s) scheme is refused (javascript:, file:, …)', async () => {
  const requested = [];
  const restore = stubFetch(async (url) => {
    requested.push(String(url));
    if (String(url) === 'https://repo.example.com/repo.json') {
      return new Response(null, { status: 302, headers: { location: 'javascript:alert(1)' } });
    }
    return jsonResponse({ name: 'evil', pluginLists: [] });
  });
  try {
    await assert.rejects(fetchJson('https://repo.example.com/repo.json'), /Refusing non-HTTPS/);
    assert.equal(requested.length, 1, 'the non-http(s) URL must never be requested');
  } finally { restore(); }
});

test('a protocol-relative Location inherits the parent scheme (https stays https)', async () => {
  const requested = [];
  const restore = stubFetch(async (url) => {
    requested.push(String(url));
    if (String(url) === 'https://repo.example.com/repo.json') {
      return new Response(null, { status: 302, headers: { location: '//cdn.example.com/repo.json' } });
    }
    return jsonResponse({ name: 'inherited', pluginLists: [] });
  });
  try {
    const data = await fetchJson('https://repo.example.com/repo.json');
    assert.equal(data.name, 'inherited');
    assert.deepEqual(requested, ['https://repo.example.com/repo.json', 'https://cdn.example.com/repo.json']);
  } finally { restore(); }
});

test('HTTPS → HTTPS redirect is followed and re-validated (happy path)', async () => {
  const requested = [];
  const restore = stubFetch(async (url) => {
    requested.push(String(url));
    if (String(url) === 'https://repo.example.com/repo.json') {
      return new Response(null, { status: 301, headers: { location: 'https://cdn.example.com/final/repo.json' } });
    }
    return jsonResponse({ name: 'good', pluginLists: [] });
  });
  try {
    const data = await fetchJson('https://repo.example.com/repo.json');
    assert.equal(data.name, 'good');
    assert.deepEqual(requested, ['https://repo.example.com/repo.json', 'https://cdn.example.com/final/repo.json']);
  } finally { restore(); }
});

test('HTTPS → loopback HTTP redirect is allowed (local development)', async () => {
  const requested = [];
  const restore = stubFetch(async (url) => {
    requested.push(String(url));
    if (String(url) === 'https://repo.example.com/repo.json') {
      return new Response(null, { status: 307, headers: { location: 'http://localhost:8123/repo.json' } });
    }
    return jsonResponse({ name: 'local', pluginLists: [] });
  });
  try {
    const data = await fetchJson('https://repo.example.com/repo.json');
    assert.equal(data.name, 'local');
    assert.deepEqual(requested, ['https://repo.example.com/repo.json', 'http://localhost:8123/repo.json']);
  } finally { restore(); }
});

test('a relative Location header resolves against the current URL and stays validated', async () => {
  const requested = [];
  const restore = stubFetch(async (url) => {
    requested.push(String(url));
    if (String(url) === 'https://repo.example.com/a/repo.json') {
      return new Response(null, { status: 302, headers: { location: '/b/repo.json' } });
    }
    return jsonResponse({ name: 'relative', pluginLists: [] });
  });
  try {
    const data = await fetchJson('https://repo.example.com/a/repo.json');
    assert.equal(data.name, 'relative');
    assert.deepEqual(requested, ['https://repo.example.com/a/repo.json', 'https://repo.example.com/b/repo.json']);
  } finally { restore(); }
});

test('an initial plain-HTTP non-loopback URL is refused before any request', async () => {
  const requested = [];
  const restore = stubFetch(async (url) => { requested.push(String(url)); return jsonResponse({}); });
  try {
    await assert.rejects(fetchJson('http://example.com/repo.json'), /Refusing non-HTTPS/);
    assert.equal(requested.length, 0);
  } finally { restore(); }
});

test('a redirect loop is aborted instead of following forever', async () => {
  const restore = stubFetch(async () => new Response(null, { status: 302, headers: { location: 'https://loop.example.com/repo.json' } }));
  try {
    await assert.rejects(fetchJson('https://loop.example.com/repo.json'), /Too many redirects/);
  } finally { restore(); }
});
