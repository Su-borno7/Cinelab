'use strict';
/**
 * Media proxy security & streaming semantics:
 *   - /media requires the per-run token (handed to the renderer via IPC only)
 *   - Host must be the loopback endpoint (DNS-rebinding guard)
 *   - Origin, when present, must come from the app (file:// / null / loopback)
 *   - upstream fetch has a *header-only* timeout — slow bodies are fine
 *   - client disconnect aborts the upstream request
 * These tests bind real loopback servers (no network access needed).
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');

const { MediaProxy, rewritePlaylist } = require('../src/main/proxy');

const os = require('os');
const fs = require('fs');
const path = require('path');

function requestRaw(port, { path, headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers, method }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

function startUpstream(handler, t) {
  const server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      t.after(() => new Promise((res) => {
        server.closeAllConnections();
        server.close(() => res());
      }));
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

test('/media rejects missing and wrong tokens, accepts the IPC-issued one', async (t) => {
  const base = await startUpstream((req, res) => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('hello'); }, t);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const missing = await requestRaw(proxy.port, { path: `/media?u=${encodeURIComponent(base + '/file.mp4')}` });
  assert.equal(missing.status, 403);

  const wrong = await requestRaw(proxy.port, { path: `/media?u=${encodeURIComponent(base + '/file.mp4')}&t=nope` });
  assert.equal(wrong.status, 403);

  const goodUrl = proxy.urlFor(base + '/file.mp4', {});
  const good = await requestRaw(proxy.port, { path: new URL(goodUrl).pathname + new URL(goodUrl).search });
  assert.equal(good.status, 200);
  assert.equal(good.body.toString(), 'hello');
});

test('Host header mismatch is refused even with a valid token (DNS-rebinding guard)', async (t) => {
  const base = await startUpstream((req, res) => { res.writeHead(200); res.end('ok'); }, t);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const path = new URL(proxy.urlFor(base + '/a.mp4', {})).pathname + new URL(proxy.urlFor(base + '/a.mp4', {})).search;
  const res = await requestRaw(proxy.port, { path, headers: { Host: 'evil.example.com' } });
  assert.equal(res.status, 403);

  const ping = await requestRaw(proxy.port, { path: '/ping', headers: { Host: 'evil.example.com' } });
  assert.equal(ping.status, 403);
});

test('cross-origin web pages are refused; file:// and null origins pass', async (t) => {
  const base = await startUpstream((req, res) => { res.writeHead(200); res.end('ok'); }, t);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const goodUrl = new URL(proxy.urlFor(base + '/a.mp4', {}));
  const path = goodUrl.pathname + goodUrl.search;

  const evil = await requestRaw(proxy.port, { path, headers: { Origin: 'https://evil.example.com' } });
  assert.equal(evil.status, 403);

  const nullOrigin = await requestRaw(proxy.port, { path, headers: { Origin: 'null' } });
  assert.equal(nullOrigin.status, 200);

  const fileOrigin = await requestRaw(proxy.port, { path, headers: { Origin: 'file:///C:/app/index.html' } });
  assert.equal(fileOrigin.status, 200);
});

test('upstream that never sends headers fails fast; a slow body is NOT cut off', async (t) => {
  // Never-responding upstream (connection accepted, no response written).
  const stalled = http.createServer(() => { /* hold the socket open */ });
  await new Promise((resolve, reject) => { stalled.on('error', reject); stalled.listen(0, '127.0.0.1', resolve); });
  t.after(() => new Promise((res) => { stalled.closeAllConnections(); stalled.close(() => res()); }));

  // Slow-body upstream: headers immediately, body trickles over ~350ms.
  const base = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.write('chunk-1;');
    setTimeout(() => res.write('chunk-2;'), 180);
    setTimeout(() => res.end('chunk-3;'), 350);
  }, t);

  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 150 });
  await proxy.start();
  t.after(() => proxy.stop());

  const stalledUrl = new URL(proxy.urlFor(`http://127.0.0.1:${stalled.address().port}/hang`, {}));
  const started = Date.now();
  const fastFail = await requestRaw(proxy.port, { path: stalledUrl.pathname + stalledUrl.search });
  assert.equal(fastFail.status, 502);
  assert.ok(Date.now() - started < 3000, 'stalled upstream must hit the header timeout, not hang');

  const slowUrl = new URL(proxy.urlFor(base + '/movie.mp4', {}));
  const slow = await requestRaw(proxy.port, { path: slowUrl.pathname + slowUrl.search });
  assert.equal(slow.status, 200);
  assert.equal(slow.body.toString(), 'chunk-1;chunk-2;chunk-3;');
});

test('client disconnect mid-stream aborts the upstream request', async (t) => {
  let upstreamSawClose = false;
  const base = await startUpstream((req, res) => {
    res.on('close', () => { upstreamSawClose = true; });
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.write('chunk-1;');
    const timer = setInterval(() => {
      if (!res.destroyed) res.write('chunk;');
    }, 40);
    res.on('close', () => clearInterval(timer));
  }, t);

  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const mediaUrl = new URL(proxy.urlFor(base + '/movie.mp4', {}));
  await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: proxy.port, path: mediaUrl.pathname + mediaUrl.search }, (res) => {
      res.once('data', () => {
        res.destroy(); // walk away like a closed player does
        resolve();
      });
    });
    req.on('error', reject);
    req.end();
  });

  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(upstreamSawClose, true, 'upstream response socket must close once the client is gone');
});

test('rewritten HLS playlists keep the proxy token on every referenced URL', () => {
  const out = rewritePlaylist('#EXTM3U\n#EXT-X-KEY:URI="key.key"\nseg1.ts', 'https://cdn.test/live/master.m3u8', '', 'tok123');
  assert.ok(out.includes('/media?u='), 'segment must go through the proxy');
  assert.ok(out.includes('t=tok123'), 'token must be carried into rewritten URLs');
  const keyLine = out.split('\n').find((l) => l.includes('EXT-X-KEY'));
  assert.ok(keyLine.includes('t=tok123'));
});

test('a gzip upstream that ignores Accept-Encoding: identity is decoded with no stale content-length', async (t) => {
  const zlib = require('zlib');
  const payload = Buffer.alloc(4096, 65);
  const gz = zlib.gzipSync(payload);
  const base = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-encoding': 'gzip', 'content-length': gz.length });
    res.end(gz);
  }, t);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = proxy.urlFor(base + '/f.bin', {});
  const out = await requestRaw(proxy.port, { path: new URL(url).pathname + new URL(url).search });
  assert.equal(out.status, 200);
  assert.equal(out.body.length, payload.length, 'client gets the decompressed bytes');
  assert.equal(out.headers['content-length'], undefined, 'stale compressed content-length must not reach the client');
});

test('a failing .m3u8 upstream is forwarded as-is, not rewritten into a “playlist”', async (t) => {
  const base = await startUpstream((req, res) => { res.writeHead(404, { 'content-type': 'text/html' }); res.end('<h1>nope</h1>'); }, t);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = proxy.urlFor(base + '/live.m3u8', {});
  const out = await requestRaw(proxy.port, { path: new URL(url).pathname + new URL(url).search });
  assert.equal(out.status, 404);
  assert.equal(out.body.toString(), '<h1>nope</h1>');
});

test('proxy requests identity encoding from upstream', async (t) => {
  let acceptEncoding = null;
  const base = await startUpstream((req, res) => { acceptEncoding = req.headers['accept-encoding']; res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': 2 }); res.end('ok'); }, t);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = proxy.urlFor(base + '/f.bin', {});
  await requestRaw(proxy.port, { path: new URL(url).pathname + new URL(url).search });
  assert.equal(String(acceptEncoding).toLowerCase(), 'identity');
});

test('/local serves a media file under the download root with Range support', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-local-'));
  const file = path.join(dir, 'movie.mp4.part'); // growing-remux staging name
  const payload = Buffer.alloc(8192, 7);
  fs.writeFileSync(file, payload);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, localRoots: [dir] });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = new URL(proxy.localUrlFor(file));
  const pathAndQuery = url.pathname + url.search;

  const full = await requestRaw(proxy.port, { path: pathAndQuery });
  assert.equal(full.status, 200);
  assert.equal(full.headers['content-type'], 'video/mp4', '.part inherits the media type from the real extension');
  assert.equal(full.headers['accept-ranges'], 'bytes');
  assert.equal(full.headers['cache-control'], 'no-store', 'growing files must not be cached');
  assert.equal(full.body.length, payload.length);

  const range = await requestRaw(proxy.port, { path: pathAndQuery, headers: { Range: 'bytes=100-199' } });
  assert.equal(range.status, 206);
  assert.equal(range.headers['content-range'], `bytes 100-199/${payload.length}`);
  assert.equal(range.body.length, 100);
  assert.equal(range.body.equals(payload.subarray(100, 200)), true);

  const suffix = await requestRaw(proxy.port, { path: pathAndQuery, headers: { Range: 'bytes=-16' } });
  assert.equal(suffix.status, 206);
  assert.equal(suffix.body.length, 16);

  const unsatisfiable = await requestRaw(proxy.port, { path: pathAndQuery, headers: { Range: 'bytes=99999-' } });
  assert.equal(unsatisfiable.status, 416);

  const missing = await requestRaw(proxy.port, { path: new URL(proxy.localUrlFor(path.join(dir, 'gone.mp4'))).pathname + new URL(proxy.localUrlFor(path.join(dir, 'gone.mp4'))).search });
  assert.equal(missing.status, 404);
});

test('/local refuses bad tokens, paths outside the root, and non-media extensions', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-local-'));
  const inside = path.join(dir, 'ok.mp4');
  fs.writeFileSync(inside, Buffer.alloc(64, 1));
  const outside = path.join(os.tmpdir(), `cinelab-outside-${process.pid}.mp4`);
  fs.writeFileSync(outside, Buffer.alloc(64, 2));
  t.after(() => { try { fs.unlinkSync(outside); } catch { /* ignore */ } });
  const readme = path.join(dir, 'notes.txt');
  fs.writeFileSync(readme, 'not media');

  const proxy = new MediaProxy({ allowPrivateUpstreams: true, localRoots: [dir] });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = new URL(proxy.localUrlFor(inside));
  const good = url.pathname + url.search;

  const noToken = await requestRaw(proxy.port, { path: url.pathname + url.search.replace(/&t=.*$/, '') });
  assert.equal(noToken.status, 403);
  const wrongToken = await requestRaw(proxy.port, { path: url.pathname + url.search.replace(/&t=.*$/, '&t=nope') });
  assert.equal(wrongToken.status, 403);

  const outsideUrl = new URL(proxy.localUrlFor(outside));
  const outsideRes = await requestRaw(proxy.port, { path: outsideUrl.pathname + outsideUrl.search });
  assert.equal(outsideRes.status, 403, 'outside the download root');

  const readmeUrl = new URL(proxy.localUrlFor(readme));
  const readmeRes = await requestRaw(proxy.port, { path: readmeUrl.pathname + readmeUrl.search });
  assert.equal(readmeRes.status, 415, 'non-media extension refused');

  // traversal that escapes the root must also be refused even if it ends in .mp4
  const traversalUrl = new URL(proxy.localUrlFor(path.join(dir, '..', '..', 'etc', 'passwd.mp4')));
  const traversal = await requestRaw(proxy.port, { path: traversalUrl.pathname + traversalUrl.search });
  assert.equal(traversal.status, 403);
});
