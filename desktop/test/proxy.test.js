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
  const proxy = new MediaProxy({ headerTimeoutMs: 1000 });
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
  const proxy = new MediaProxy({ headerTimeoutMs: 1000 });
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
  const proxy = new MediaProxy({ headerTimeoutMs: 1000 });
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

  const proxy = new MediaProxy({ headerTimeoutMs: 150 });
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

  const proxy = new MediaProxy({ headerTimeoutMs: 1000 });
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
