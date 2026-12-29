'use strict';
/**
 * Local-media roots — playback/reveal/probe for downloads made before a
 * download-folder change must keep working. The sandbox is the current folder
 * plus every folder a download was known to be written to (registry filePaths)
 * plus folders remembered when the user switched. Renderer-supplied roots are
 * never involved.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { mediaRoots, isInsideRoots } = require('../src/main/localMedia');
const { MediaProxy } = require('../src/main/proxy');

function requestRaw(port, { path: reqPath, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('the current download folder is always a root', () => {
  const roots = mediaRoots({ current: '/dl/current', history: [], filePaths: [] });
  assert.deepEqual(roots, [path.resolve('/dl/current')]);
});

test('a folder recorded in the downloads registry stays valid after a folder switch', () => {
  const roots = mediaRoots({ current: '/dl/new', history: [], filePaths: ['/dl/old/movie.mp4'] });
  assert.ok(roots.includes(path.resolve('/dl/old')), 'registry filePath directory must be a root');
  assert.equal(isInsideRoots('/dl/old/movie.mp4', roots), true, 'the old download itself must be playable');
  assert.equal(isInsideRoots('/dl/old/other.mkv', roots), true, 'siblings in the old folder must be playable');
  assert.equal(isInsideRoots('/dl/new/movie.mp4', roots), true, 'the new folder stays valid too');
});

test('a remembered previous folder (history flag) stays valid', () => {
  const roots = mediaRoots({ current: '/dl/new', history: ['/media/old downloads'], filePaths: [] });
  assert.equal(isInsideRoots('/media/old downloads/a.mp4', roots), true);
});

test('a sibling with a shared path prefix is not inside the root', () => {
  const roots = mediaRoots({ current: '/dl/new', history: [], filePaths: ['/dl/old/movie.mp4'] });
  assert.equal(isInsideRoots('/dl/old2/movie.mp4', roots), false);
  assert.equal(isInsideRoots('/etc/passwd', roots), false);
  assert.equal(isInsideRoots('/dl', roots), false, 'the parent of a root is not inside any root');
});

test('roots are deduplicated and unresolvable entries are skipped', () => {
  const roots = mediaRoots({ current: '/dl', history: ['/dl', ''], filePaths: ['/dl/a.mp4', null] });
  assert.deepEqual(roots, [path.resolve('/dl')]);
});

test('isInsideRoots accepts a root itself and rejects non-string-ish input', () => {
  const roots = [path.resolve('/dl')];
  assert.equal(isInsideRoots('/dl', roots), true);
  assert.equal(isInsideRoots('', roots), false);
});

test('a lazy function-valued localRoots lets the proxy serve a past-folder download and nothing else', async (t) => {
  // Mirrors how main.js wires the proxy: roots are resolved lazily per request.
  const current = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-now-'));
  const past = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-old-'));
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-elsewhere-'));
  const pastFile = path.join(past, 'older-download.mp4');
  const elsewhereFile = path.join(elsewhere, 'never.mp4');
  fs.writeFileSync(pastFile, Buffer.alloc(128, 3));
  fs.writeFileSync(elsewhereFile, Buffer.alloc(128, 4));

  const rootsOption = () => mediaRoots({ current, history: [], filePaths: [pastFile] });
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, localRoots: rootsOption });
  await proxy.start();
  t.after(() => proxy.stop());

  const pastUrl = new URL(proxy.localUrlFor(pastFile));
  const pastRes = await requestRaw(proxy.port, { path: pastUrl.pathname + pastUrl.search });
  assert.equal(pastRes.status, 200, 'a download from the previous folder must be servable after the switch');
  assert.equal(pastRes.body.length, 128);

  const elsewhereUrl = new URL(proxy.localUrlFor(elsewhereFile));
  const refused = await requestRaw(proxy.port, { path: elsewhereUrl.pathname + elsewhereUrl.search });
  assert.equal(refused.status, 403, 'a path that was never a download folder must stay refused');
});
