'use strict';
/**
 * Media proxy hardening tests:
 *   - SSRF guard: loopback/private/link-local upstream literals are refused in /media and /transcode
 *   - redirect hops are re-validated — a redirect into a private range is refused
 *   - /media follows public redirects, and HLS playlists are resolved against the FINAL url
 *   - proxy.stop() SIGKILLs in-flight transcode children so none outlive the app
 *   - an intentional client abort never fires onTranscodeFail (the transcode did not "fail")
 * Network is stubbed or loopback-only; no external requests.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { EventEmitter } = require('events');
const { Readable } = require('stream');

const { MediaProxy, isPrivateHostname, isPrivateTargetUrl, _internal } = require('../src/main/proxy');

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

function stubGlobalFetch(t, handler) {
  const original = global.fetch;
  global.fetch = handler;
  t.after(() => { global.fetch = original; });
}

/* ── isPrivateHostname matrix ─────────────────────────────────────────────── */

test('isPrivateHostname classifies loopback, private, link-local, and public hosts', () => {
  const priv = ['127.0.0.1', '127.0.0.255', '10.0.0.8', '172.16.5.4', '172.31.255.255', '192.168.1.1', '169.254.1.1',
    '0.0.0.0', 'localhost', 'a.localhost', 'ip6-localhost', '[::1]', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '::ffff:10.1.2.3', '[::ffff:10.1.2.3]', 'fc00::1234', 'fdab:cd::1', 'fe80::a', '100.64.0.1'];
  for (const h of priv) assert.equal(isPrivateHostname(h), true, h);
  const pub = ['8.8.8.8', '1.1.1.1', 'cdn.example.com', '[2001:4860:4860::8888]', '::ffff:8.8.8.8', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1'];
  for (const h of pub) assert.equal(isPrivateHostname(h), false, h);
});

test('isPrivateTargetUrl: URL parser normalizes numeric/hex hosts before we classify', () => {
  assert.equal(isPrivateTargetUrl('http://2130706433/'), true, 'integer-encoded 127.0.0.1');
  assert.equal(isPrivateTargetUrl('http://0x7f.1/'), true, 'hex-encoded 127.0.0.1');
  assert.equal(isPrivateTargetUrl('http://127.1/'), true, 'short 127.0.0.1 form');
  assert.equal(isPrivateTargetUrl('http://[::ffff:127.0.0.1]/'), true, 'IPv4-mapped loopback');
  assert.equal(isPrivateTargetUrl('http://192.168.0.1/admin'), true);
  assert.equal(isPrivateTargetUrl('http://localhost:8080/'), true);
  assert.equal(isPrivateTargetUrl('https://cdn.example.com/'), false);
  assert.equal(isPrivateTargetUrl('file:///etc/passwd'), true, 'non-http(s) is refused');
  assert.equal(isPrivateTargetUrl('gopher://127.0.0.1/'), true);
});

/* ── /media SSRF guard ────────────────────────────────────────────────────── */

test('/media refuses loopback and private upstream literals, even with a valid token', async (t) => {
  const proxy = new MediaProxy({ headerTimeoutMs: 200 });
  await proxy.start();
  t.after(() => proxy.stop());

  for (const target of ['http://127.0.0.1:9/x.mp4', 'http://10.1.2.3/x.mp4', 'http://192.168.0.5/x.mp4',
    'http://169.254.169.254/latest/meta-data', 'http://localhost:8080/x.mp4', 'http://[::1]:9/x.mp4',
    'http://[::ffff:127.0.0.1]/x.mp4', 'http://2130706433/x.mp4', 'http://172.16.0.1/x.mp4']) {
    const path = new URL(proxy.urlFor(target, {})).pathname + new URL(proxy.urlFor(target, {})).search;
    const res = await requestRaw(proxy.port, { path });
    assert.equal(res.status, 403, target);
  }
});

test('/transcode refuses a private upstream literal before it touches ffmpeg', async (t) => {
  const spawnCalls = [];
  const proxy = new MediaProxy({
    transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl: (c, a, o) => { spawnCalls.push({ c, a, o }); const ch = new EventEmitter(); ch.stdout = Readable.from([]); ch.stderr = Readable.from([]); ch.kill = () => {}; return ch; } },
  });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = proxy.transcodeUrlFor('http://192.168.0.5/internal.mkv', null, 0);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 403);
  assert.equal(spawnCalls.length, 0, 'ffmpeg must not be spawned for a private input');
});

test('/media: a redirect into a private range is refused; public redirects are followed', async (t) => {
  stubGlobalFetch(t, async (url) => {
    const u = String(url);
    if (u === 'https://cdn.example.com/movie.mp4') {
      return new Response('found', { status: 302, headers: { location: 'http://192.168.1.1/secret-admin' } });
    }
    if (u === 'https://cdn.example.com/public.mp4') {
      return new Response('found', { status: 302, headers: { location: 'https://edge.example.com/final.mp4' } });
    }
    if (u === 'https://edge.example.com/final.mp4') {
      return new Response('public-bytes', { status: 200, headers: { 'content-type': 'video/mp4' } });
    }
    throw new Error(`unexpected fetch in test: ${u}`);
  });
  const proxy = new MediaProxy({ headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());

  const blocked = new URL(proxy.urlFor('https://cdn.example.com/movie.mp4', {}));
  const r1 = await requestRaw(proxy.port, { path: blocked.pathname + blocked.search });
  assert.equal(r1.status, 403);
  assert.match(r1.body.toString(), /private or loopback/);

  const followed = new URL(proxy.urlFor('https://cdn.example.com/public.mp4', {}));
  const r2 = await requestRaw(proxy.port, { path: followed.pathname + followed.search });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.toString(), 'public-bytes');
});

test('/media: a redirect to a non-http(s) scheme is refused', async (t) => {
  stubGlobalFetch(t, async () => new Response('found', { status: 302, headers: { location: 'file:///etc/passwd' } }));
  const proxy = new MediaProxy({ headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());
  const u = new URL(proxy.urlFor('https://cdn.example.com/x.mp4', {}));
  const res = await requestRaw(proxy.port, { path: u.pathname + u.search });
  assert.equal(res.status, 403);
});

test('/media: redirect loops are cut off', async (t) => {
  stubGlobalFetch(t, async () => new Response('loop', { status: 302, headers: { location: 'https://cdn.example.com/loop.mp4' } }));
  const proxy = new MediaProxy({ headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());
  const u = new URL(proxy.urlFor('https://cdn.example.com/loop.mp4', {}));
  const res = await requestRaw(proxy.port, { path: u.pathname + u.search });
  assert.equal(res.status, 403);
  assert.match(res.body.toString(), /Too many redirects/i);
});

test('redirected HLS playlists are resolved against the FINAL url, not the original', async (t) => {
  const base = await startUpstream((req, res) => {
    if (req.url === '/pl.m3u8') {
      res.writeHead(302, { location: '/v2/playlist.m3u8' });
      return res.end();
    }
    if (req.url === '/v2/playlist.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end('#EXTM3U\n#EXTINF:10,\nseg1.ts\n');
    }
    res.writeHead(404); res.end();
  }, t);
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, headerTimeoutMs: 1000 });
  await proxy.start();
  t.after(() => proxy.stop());
  const u = new URL(proxy.urlFor(base + '/pl.m3u8', {}));
  const res = await requestRaw(proxy.port, { path: u.pathname + u.search });
  assert.equal(res.status, 200);
  const body = res.body.toString();
  const segMatch = /[?&]u=([^&\s]+)/.exec(body);
  assert.ok(segMatch, 'segment line was proxified');
  assert.equal(new URL(decodeURIComponent(segMatch[1])).pathname, '/v2/seg1.ts', 'segment resolves against the redirect target');
});

/* ── transcode children lifecycle ─────────────────────────────────────────── */

test('proxy.stop() SIGKILLs in-flight transcode children', async (t) => {
  const base = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.end('x'); // irrelevant — ffmpeg is faked
  }, t);
  const spawnCalls = [];
  let lastChild = null;
  const proxy = new MediaProxy({
    allowPrivateUpstreams: true,
    transcode: {
      ffmpegPath: '/fake/ffmpeg',
      spawnImpl: (cmd, args) => {
        spawnCalls.push({ cmd, args });
        const child = new EventEmitter();
        child.stdout = new Readable({ read() {} }); // silent, never ends
        child.stderr = new Readable({ read() {} });
        child.__signals = [];
        child.kill = (signal) => { child.__signals.push(signal); process.nextTick(() => child.emit('close', -1, signal)); return true; };
        lastChild = child;
        return child;
      },
    },
  });
  await proxy.start();

  const url = new URL(proxy.transcodeUrlFor(base + '/a.mkv', null, 0));
  const req = http.get({ host: '127.0.0.1', port: proxy.port, path: url.pathname + url.search }, (res) => {
    res.resume();
  });
  req.on('error', () => { /* socket torn down by stop() */ });
  // wait for ffmpeg to be spawned
  const startWait = Date.now();
  while (!lastChild && Date.now() - startWait < 2000) {
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(lastChild, 'ffmpeg was spawned for the transcode');
  proxy.stop();
  assert.deepEqual(lastChild.__signals, ['SIGKILL'], 'in-flight ffmpeg is killed on shutdown');
  assert.equal(proxy.transcodeChildren.size, 0, 'transcode child registry is drained');
  req.destroy();
});

test('an intentional client abort does not fire onTranscodeFail', async (t) => {
  const base = await startUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.end('x');
  }, t);
  let lastChild = null;
  const fails = [];
  const proxy = new MediaProxy({
    allowPrivateUpstreams: true,
    onTranscodeFail: (info) => fails.push(info),
    transcode: {
      ffmpegPath: '/fake/ffmpeg',
      spawnImpl: () => {
        const child = new EventEmitter();
        child.stdout = new Readable({ read() {} }); // never produces a byte
        child.stderr = Readable.from([Buffer.from('fake ffmpeg log\n')]);
        child.kill = (signal) => { child.__killed = signal; process.nextTick(() => child.emit('close', -1, signal)); return true; };
        lastChild = child;
        return child;
      },
    },
  });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = new URL(proxy.transcodeUrlFor(base + '/a.mkv', null, 0));
  const req = http.get({ host: '127.0.0.1', port: proxy.port, path: url.pathname + url.search });
  req.on('error', () => {});
  // wait until ffmpeg is actually spawned before the client "goes away"
  const startWait = Date.now();
  while (!lastChild && Date.now() - startWait < 2000) {
    await new Promise((r) => setImmediate(r));
  }
  assert.ok(lastChild, 'ffmpeg was spawned for the transcode');
  req.destroy(new Error('client closed the player')); // like a closed <video> element
  // give the close → SIGKILL → child-close chain a chance to run
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(lastChild && lastChild.__killed, 'SIGKILL', 'ffmpeg is killed when the client leaves');
  assert.equal(fails.length, 0, 'an intentional abort is NOT reported as a transcode failure');
});

test('waitForDrain resolves on drain and on client close', async () => {
  const { waitForDrain } = _internal;
  const mk = () => {
    const ee = new EventEmitter();
    ee.removeListener = ee.removeListener.bind(ee);
    return ee;
  };
  const r1 = mk();
  const p1 = waitForDrain(r1);
  r1.emit('drain');
  await p1;
  const r2 = mk();
  const p2 = waitForDrain(r2);
  r2.emit('close'); // client vanished without draining — must not hang
  await p2;
});
