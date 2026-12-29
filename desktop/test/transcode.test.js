'use strict';
/**
 * ffmpeg sidecar unit tests. No real ffmpeg is spawned: availability uses an
 * injected spawn fake, and the proxy /transcode route is exercised with a
 * fake child process that emits MP4 bytes.
 */
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { EventEmitter } = require('events');
const { Readable } = require('stream');

const transcode = require('../src/main/transcode');
const { MediaProxy } = require('../src/main/proxy');

test('buildFfmpegArgs: info-level logging keeps the Duration banner (seek bar depends on it), stats silenced', () => {
  const args = transcode.buildFfmpegArgs({ url: 'https://ex.com/v.mkv' });
  const loglevel = args.indexOf('-loglevel');
  assert.ok(loglevel !== -1 && args[loglevel + 1] === 'info', 'loglevel must be info — warning suppresses the banner');
  assert.ok(!args.includes('warning'), 'warning level must not be used');
  assert.ok(args.includes('-nostats'), 'periodic progress spam is suppressed');
});

test('buildFfmpegArgs: -ss restarts re-encode video (seek keeps A/V aligned), no -ss at zero', () => {
  const args = transcode.buildFfmpegArgs({ url: 'https://ex.com/v.mkv', headers: { Referer: 'https://ex.com/' }, ss: 95 });
  const i = args.indexOf('-i');
  const ss = args.indexOf('-ss');
  assert.ok(ss !== -1 && i !== -1 && ss < i, '-ss must precede -i (input seeking)');
  assert.equal(args[ss + 1], '95');
  assert.deepEqual(args.slice(i, i + 2), ['-i', 'https://ex.com/v.mkv']);
  assert.ok(args.includes('aac'), 'audio encoded to AAC');
  const cv = args.indexOf('-c:v');
  assert.equal(args[cv + 1], 'libx264', 'video re-encoded on seek restarts: -c:v copy starts at the prior keyframe while audio starts sample-accurately at -ss (A/V desync)');
  assert.ok(!args.includes('copy'), 'video is not copied on seek restarts');
  assert.ok(args.join(' ').includes('frag_keyframe'), 'fragmented MP4 output');
  assert.equal(args[args.length - 1], 'pipe:1');
  const headersAt = args.indexOf('-headers');
  assert.ok(headersAt !== -1 && /Referer: https:\/\/ex\.com\//.test(args[headersAt + 1]), 'headers passed via -headers');
});

test('buildFfmpegArgs: outputSeek puts -ss after -i (decode-and-discard, works on non-Range hosts)', () => {
  const args = transcode.buildFfmpegArgs({ url: 'https://ex.com/v.mkv', ss: 3600, outputSeek: true });
  const i = args.indexOf('-i');
  const ss = args.indexOf('-ss');
  assert.ok(ss !== -1 && i !== -1 && ss > i, '-ss must FOLLOW -i (output seeking)');
  assert.equal(args[ss + 1], '3600');
  assert.ok(!args.includes('-accurate_seek'), 'output seeking must not carry the input-only -accurate_seek (ffmpeg aborts: "cannot be applied to output url")');
  const cv = args.indexOf('-c:v');
  assert.equal(args[cv + 1], 'libx264', 'still re-encodes for A/V alignment');
  // input-seek default unchanged
  const fast = transcode.buildFfmpegArgs({ url: 'https://ex.com/v.mkv', ss: 3600 });
  assert.ok(fast.indexOf('-ss') < fast.indexOf('-i'), 'default stays input seeking');
});

test('buildFfmpegArgs: zero/absent offset omits -ss entirely', () => {
  assert.equal(transcode.buildFfmpegArgs({ url: 'https://ex.com/a.mp4' }).includes('-ss'), false);
  assert.equal(transcode.buildFfmpegArgs({ url: 'https://ex.com/a.mp4', ss: 0 }).includes('-ss'), false);
});

test('inputArgs: CRLF in header values is stripped (no arg injection)', () => {
  const args = transcode.inputArgs('https://ex.com/a.mp4', { Referer: 'https://ex.com/\r\nX-Evil: yes' });
  const headersValue = args[args.indexOf('-headers') + 1];
  const lines = headersValue.split('\r\n').map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(lines, ['Referer: https://ex.com/ X-Evil: yes'], 'value is flattened into exactly one header line');
});

test('buildFfmpegArgs: dual-audio select maps 0:a:N and re-encodes undecodable video', () => {
  const dual = transcode.buildFfmpegArgs({ url: 'https://ex.com/v.mkv', audioIndex: 1 });
  assert.ok(dual.includes('0:a:1?'), 'second audio stream mapped');
  assert.equal(dual[dual.indexOf('-c:v') + 1], 'copy', 'video still copied by default');
  const re = transcode.buildFfmpegArgs({ url: 'https://ex.com/v.mkv', reEncodeVideo: true });
  assert.ok(re.includes('libx264') && re.includes('veryfast') && re.includes('23') && re.includes('yuv420p'), 'HEVC gets libx264 veryfast crf 23 yuv420p');
  assert.ok(!re.includes('copy'), 'video not copied when re-encoding');
  assert.ok(re.includes('0:a:0?'), 'default audio track unchanged');
});

test('parseProbeJson: audioStreams carry index, codec, language, title', () => {
  const ok = transcode.parseProbeJson(JSON.stringify({
    streams: [
      { codec_type: 'video', codec_name: 'hevc' },
      { codec_type: 'audio', codec_name: 'eac3', tags: { language: 'hin', title: 'Hindi Dub' } },
      { codec_type: 'audio', codec_name: 'aac', tags: { language: 'eng' } },
    ],
    format: { duration: '100' },
  }));
  assert.deepEqual(ok.audioStreams, [
    { audioIndex: 0, codec: 'eac3', language: 'hin', title: 'Hindi Dub' },
    { audioIndex: 1, codec: 'aac', language: 'eng', title: null },
  ]);
  assert.equal(ok.audioCodec, 'eac3', 'first track still the reported audioCodec');
  assert.equal(ok.videoCodec, 'hevc');
});

test('pickPlaybackMode truth table', () => {
  assert.equal(transcode.pickPlaybackMode('https://ex.com/x.mkv', { audioCodec: 'aac' }), 'transcode');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/x.mkv?a=b#c', null), 'transcode');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/x.m2ts', { audioCodec: 'ac3' }), 'transcode');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/v/master.m3u8', { audioCodec: 'eac3' }), 'transcode');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/v/master.m3u8', { audioCodec: 'aac' }), 'legacy');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/movie.mp4', null), 'legacy');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/movie.mp4', { audioCodec: 'aac', videoCodec: 'hevc' }), 'transcode', 'HEVC video needs the transcoder');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/movie.mp4', { audioCodec: 'aac', videoCodec: 'h264' }), 'legacy', 'h264 copies through fine');
  assert.equal(transcode.pickPlaybackMode('https://ex.com/movie.mp4', { audioCodec: 'aac', videoCodec: 'mpeg4' }), 'transcode', 'MPEG-4 video needs the transcoder');
});

test('parseProbeJson: extracts duration and codecs, rejects garbage', () => {
  const ok = transcode.parseProbeJson(JSON.stringify({
    streams: [{ codec_type: 'video', codec_name: 'h264' }, { codec_type: 'audio', codec_name: 'eac3' }],
    format: { duration: '7199.5' },
  }));
  assert.equal(ok.audioCodec, 'eac3');
  assert.equal(ok.durationSec, 7199.5);
  assert.equal(transcode.parseProbeJson('not json'), null);
  assert.equal(transcode.parseProbeJson('{}').audioCodec, null);
});

function fakeSpawn({ chunks = [], code = 0, stderr = 'fake ffmpeg log\n' } = {}) {
  const calls = [];
  const spawnImpl = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const child = new EventEmitter();
    child.stdout = Readable.from(chunks);
    child.stderr = Readable.from([Buffer.from(stderr)]);
    child.kill = () => {};
    // 'close' must come after stdout's 'end' — probeRemote parses stdout before close.
    if (opts && opts.stdio === 'ignore') {
      process.nextTick(() => child.emit('close', code));
    } else {
      child.stdout.on('end', () => child.emit('close', code));
    }
    return child;
  };
  return { spawnImpl, calls };
}

test('ffmpegAvailable: -version exit 0 means available, error means not', async () => {
  const good = fakeSpawn({ chunks: [], code: 0 });
  assert.equal(await transcode.ffmpegAvailable('ffmpeg', { spawnImpl: good.spawnImpl }), true);
  assert.equal(good.calls[0].args.join(' '), '-hide_banner -version');
  const bad = () => { throw new Error('not found'); };
  assert.equal(await transcode.ffmpegAvailable('ffmpeg', { spawnImpl: bad }), false);
});

test('probeRemote: parses ffprobe JSON, surfaces failures', async () => {
  const json = JSON.stringify({ streams: [{ codec_type: 'audio', codec_name: 'ac3' }], format: { duration: '123' } });
  const good = fakeSpawn({ chunks: [Buffer.from(json)], code: 0 });
  const res = await transcode.probeRemote('ffprobe', { url: 'https://ex.com/a.mkv', spawnImpl: good.spawnImpl });
  assert.equal(res.audioCodec, 'ac3');
  assert.equal(res.durationSec, 123);
  const bad = fakeSpawn({ chunks: [], code: 1, stderr: 'Server returned 403' });
  const failed = await transcode.probeRemote('ffprobe', { url: 'https://ex.com/a.mkv', spawnImpl: bad.spawnImpl });
  assert.match(failed.error, /403|exit 1/);
});

function startLocalUpstream(handler, t) {
  const server = http.createServer(handler);
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      t.after(() => new Promise((res) => { server.closeAllConnections(); server.close(() => res()); }));
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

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

test('/transcode: token gate, 200 video/mp4 stream, and -ss pass-through (Range-honoring host)', async (t) => {
  const payload = Buffer.from('FAKEMP4DATA-fragmented');
  // Local upstream that answers single-byte Range requests with 206 → input seeking is kept.
  const base = await startLocalUpstream((req, res) => {
    if (req.headers.range) { res.writeHead(206, { 'content-range': 'bytes 0-0/100', 'content-length': '1' }); return res.end('x'); }
    res.writeHead(200, { 'content-type': 'video/x-matroska', 'content-length': '100' }); res.end('x');
  }, t);
  const { spawnImpl, calls } = fakeSpawn({ chunks: [payload.subarray(0, 8), payload.subarray(8)] });
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl } });
  await proxy.start();
  t.after(() => proxy.stop());

  const denied = await requestRaw(proxy.port, { path: `/transcode?u=${encodeURIComponent('https://ex.com/a.mkv')}` });
  assert.equal(denied.status, 403);

  const url = proxy.transcodeUrlFor(`${base}/a.mkv`, { Referer: 'https://ex.com/' }, 90);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'video/mp4');
  assert.equal(res.body.toString(), payload.toString(), 'streamed bytes pass through untouched');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, '/fake/ffmpeg');
  const ss = calls[0].args.indexOf('-ss');
  const i = calls[0].args.indexOf('-i');
  assert.ok(ss !== -1 && i !== -1 && ss < i, 'a 206 host keeps fast input seeking');
  assert.equal(calls[0].args[ss + 1], '90');
});

test('/transcode: seek falls back to output seeking when the origin ignores Range (the "progress bar restarts from 0" fix)', async (t) => {
  // Upstream that ignores Range and answers 200 always. ffmpeg's input -ss would be silently
  // ignored there, so the proxy must place -ss AFTER -i instead.
  const base = await startLocalUpstream((req, res) => {
    res.writeHead(200, { 'content-type': 'video/x-matroska', 'content-length': '100' }); res.end('x');
  }, t);
  const { spawnImpl, calls } = fakeSpawn({ chunks: [Buffer.from('FRAG')] });
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl } });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = proxy.transcodeUrlFor(`${base}/a.mkv`, null, 90);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 200);
  const ss = calls[0].args.indexOf('-ss');
  const i = calls[0].args.indexOf('-i');
  assert.ok(ss !== -1 && i !== -1 && ss > i, 'output seeking: -ss placed AFTER -i');
  assert.equal(calls[0].args[ss + 1], '90');
  assert.ok(!calls[0].args.includes('-accurate_seek'), 'no input-only -accurate_seek in output-seek args');
});

test('/transcode: a=1&venc=1 select the second audio track and re-encode video', async (t) => {
  const { spawnImpl, calls } = fakeSpawn({ chunks: [Buffer.from('FRAG')] });
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl } });
  await proxy.start();
  t.after(() => proxy.stop());
  const url = proxy.transcodeUrlFor('https://ex.com/a.mkv', null, 0, { audioIndex: 1, reEncodeVideo: true });
  assert.match(url, /a=1/, 'audio index in the URL');
  assert.match(url, /venc=1/, 're-encode flag in the URL');
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 200);
  const args = calls[0].args.join(' ');
  assert.match(args, /0:a:1\?/, 'ffmpeg maps the second audio stream');
  assert.match(args, /libx264/, 'ffmpeg re-encodes the video');
  assert.doesNotMatch(args, /-c:v copy/, 'video is not copied');
});

test('/transcode: ffmpeg stderr banner reports the stream duration (once)', async (t) => {
  const payload = Buffer.from('FAKEMP4DATA');
  const { spawnImpl } = fakeSpawn({ chunks: [payload], stderr: 'Input #0, matroska, from URL:\n  Duration: 01:23:45.67, start: 0.000000, bitrate: 500 kb/s\n' });
  const seen = [];
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl }, onDuration: (url, dur) => seen.push([url, dur]) });
  await proxy.start();
  t.after(() => proxy.stop());
  const url = proxy.transcodeUrlFor('https://ex.com/a.mkv', null, 0);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [['https://ex.com/a.mkv', 1 * 3600 + 23 * 60 + 45.67]]);
});

test('/transcode: onDuration fires even when the Duration line is split across stderr chunks', async (t) => {
  const splitSpawn = (cmd, args) => {
    const child = new EventEmitter();
    child.stdout = Readable.from([Buffer.from('FRAG')]);
    child.stderr = Readable.from([
      Buffer.from('Input #0, matros'),
      Buffer.from('ka, from URL:\n  Duration: 00:42:05.12, start: 0.000000, bitrate: 700 kb/s\n'),
    ]);
    child.kill = () => {};
    child.stdout.on('end', () => child.emit('close', 0));
    return child;
  };
  const seen = [];
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl: splitSpawn }, onDuration: (u, d) => seen.push([u, d]) });
  await proxy.start();
  t.after(() => proxy.stop());
  const url = proxy.transcodeUrlFor('https://ex.com/split.mkv', null, 0);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [['https://ex.com/split.mkv', 42 * 60 + 5.12]]);
});

test('parseFfmpegDuration: pulls HH:MM:SS.ss from the banner, rejects junk', () => {
  assert.equal(transcode.parseFfmpegDuration('  Duration: 00:00:06.40, start: 0.000000'), 6.4);
  assert.equal(transcode.parseFfmpegDuration('Duration: 02:15:42.00'), 2 * 3600 + 15 * 60 + 42);
  assert.equal(transcode.parseFfmpegDuration('no duration here'), null);
});

test('/transcode: 200 headers flush BEFORE ffmpeg produces its first byte', async (t) => {
  // Regression for the 1080p "player loads forever then throws an error" report: an
  // output-seek restart can take minutes before its first frame; Node only flushes
  // writeHead on first write, so the response headers used to leave with the first
  // chunk (and Chromium kills headerless responses). Headers must go out in ~1 s.
  const slowSpawn = () => {
    const child = new EventEmitter();
    const s = new Readable({ read() {} });
    child.stdout = s;
    child.stderr = new Readable({ read() {} });
    child.kill = () => { s.destroy(); };
    setTimeout(() => { s.push(Buffer.from('FRAG')); s.push(null); child.emit('close', 0); }, 2500);
    return child;
  };
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl: slowSpawn } });
  await proxy.start();
  t.after(() => proxy.stop());
  // ss=0 keeps the Range probe out of the path — headers must flush at ~1 s regardless.
  const url = proxy.transcodeUrlFor('https://ex.com/a.mkv', null, 0);
  const t0 = Date.now();
  const headersAt = await new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const at = Date.now() - t0;
      res.resume();
      res.on('end', () => resolve(at));
    });
    req.on('error', reject);
  });
  assert.ok(headersAt < 2000, `headers must flush before the first byte (flush timer ~1 s), got ${headersAt} ms`);
});

test('/transcode: ffmpeg producing nothing yields 502', async (t) => {
  const { spawnImpl } = fakeSpawn({ chunks: [], code: 1, stderr: 'Server returned 403 Forbidden' });
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl } });
  await proxy.start();
  t.after(() => proxy.stop());
  const url = proxy.transcodeUrlFor('https://ex.com/a.mkv', null, 0);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 502);
  assert.match(res.body.toString(), /403/);
});

test('/transcode: ffmpeg dying without producing bytes calls onTranscodeFail with the stderr tail', async (t) => {
  const { spawnImpl } = fakeSpawn({ chunks: [], code: 1, stderr: 'x264 encoder not found\n' });
  const seen = [];
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl }, onTranscodeFail: (info) => seen.push(info) });
  await proxy.start();
  t.after(() => proxy.stop());
  const url = proxy.transcodeUrlFor('https://ex.com/a.mkv', null, 0);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 502, 'ffmpeg died before the ~1 s flush → 502 as before');
  assert.equal(seen.length, 1, 'diagnostic callback fires exactly once');
  assert.match(seen[0].tail, /x264 encoder not found/);
  assert.equal(seen[0].offset, 0);
});

test('/transcode: onTranscodeFail does NOT fire when ffmpeg streams bytes', async (t) => {
  const { spawnImpl } = fakeSpawn({ chunks: [Buffer.from('FRAG')] });
  const seen = [];
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl }, onTranscodeFail: (info) => seen.push(info) });
  await proxy.start();
  t.after(() => proxy.stop());
  const url = proxy.transcodeUrlFor('https://ex.com/a.mkv', null, 0);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 200);
  assert.equal(seen.length, 0, 'a healthy stream does not raise a failure diagnostic');
});

test('/transcode: a network-uncertain Range probe is cached briefly (no re-probe per seek)', async (t) => {
  // Host kills the probe's connection (BDIX single-connection tokens do this). The probe
  // answers "uncertain" — before this fix every seek re-probed (4 s + another connection).
  let hits = 0;
  const base = await startLocalUpstream((req, res) => { hits += 1; req.socket.destroy(); }, t);
  const { spawnImpl } = fakeSpawn({ chunks: [Buffer.from('FRAG')] });
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl } });
  await proxy.start();
  t.after(() => proxy.stop());
  for (let i = 0; i < 2; i += 1) {
    const url = proxy.transcodeUrlFor(`${base}/a.mkv`, null, 90);
    const parsed = new URL(url);
    const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
    assert.equal(res.status, 200);
  }
  assert.equal(hits, 1, 'the uncertain probe answer is cached instead of re-probing on the next seek');
});

test('/transcode: 503 when the sidecar is missing', async (t) => {
  const proxy = new MediaProxy();
  await proxy.start();
  t.after(() => proxy.stop());
  const res = await requestRaw(proxy.port, { path: `/transcode?u=${encodeURIComponent('https://ex.com/a.mkv')}&t=${proxy.token}` });
  assert.equal(res.status, 503);
});

/* ── Local (downloads-folder) transcode inputs ──────────────────────────── */

test('inputArgs: local absolute path uses the file-only whitelist — no HTTP flags or headers', () => {
  const fsPath = require('path').join(require('os').tmpdir(), 'movie.mkv');
  const args = transcode.inputArgs(fsPath, { Referer: 'https://ex.com/', 'User-Agent': 'UA' });
  const wi = args.indexOf('-protocol_whitelist');
  assert.equal(args[wi + 1], 'file', 'file protocol only — never concat/subfile/http');
  assert.ok(!args.includes('-reconnect'), 'no network reconnect flags for a plain file');
  assert.ok(!args.includes('-user_agent'), 'no user-agent for a plain file');
  assert.ok(!args.includes('-headers'), 'no headers for a plain file');
});

test('buildFfmpegArgs: local file input passes the raw path under the file whitelist, input seek kept', () => {
  const args = transcode.buildFfmpegArgs({ url: '/data/dl/movie.mkv', ss: 30 });
  assert.equal(args[args.indexOf('-i') + 1], '/data/dl/movie.mkv');
  assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'file');
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'), 'local files keep input seeking');
});

test('/transcode: serves a local file inside the downloads root — ffmpeg gets the resolved path and file whitelist', async (t) => {
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-local-'));
  const file = path.join(dir, 'movie.mkv');
  fs.writeFileSync(file, Buffer.alloc(64, 3));
  const { spawnImpl, calls } = fakeSpawn({ chunks: [Buffer.from('FRAG')] });
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl }, localRoots: [dir] });
  await proxy.start();
  t.after(() => proxy.stop());

  const url = proxy.transcodeUrlFor(file, null, 12);
  const parsed = new URL(url);
  const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'video/mp4');
  assert.equal(res.body.toString(), 'FRAG');
  const args = calls[0].args;
  assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'file');
  assert.equal(args[args.indexOf('-i') + 1], path.resolve(file));
  const ss = args.indexOf('-ss');
  const i = args.indexOf('-i');
  assert.ok(ss !== -1 && i !== -1 && ss < i, 'local files keep fast input seeking — no Range probe needed');
  assert.equal(args[ss + 1], '12');
});

test('/transcode: refuses paths outside the root, non-media extensions, file:// URLs and relative paths', async (t) => {
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-local-'));
  const inside = path.join(dir, 'ok.mkv');
  fs.writeFileSync(inside, Buffer.alloc(8, 1));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-outside-'));
  const outsideFile = path.join(outsideDir, 'secret.mkv');
  fs.writeFileSync(outsideFile, Buffer.alloc(8, 1));
  t.after(() => { try { fs.rmSync(outsideDir, { recursive: true, force: true }); } catch { /* ignore */ } });
  const txt = path.join(dir, 'notes.txt');
  fs.writeFileSync(txt, 'not media');
  const spawnImpl = () => { throw new Error('ffmpeg must not spawn for refused targets'); };
  const proxy = new MediaProxy({ allowPrivateUpstreams: true, transcode: { ffmpegPath: '/fake/ffmpeg', spawnImpl }, localRoots: [dir] });
  await proxy.start();
  t.after(() => proxy.stop());

  for (const bad of [outsideFile, txt, 'file:///etc/passwd', 'relative/path.mkv']) {
    const url = proxy.transcodeUrlFor(bad, null, 0);
    const parsed = new URL(url);
    const res = await requestRaw(proxy.port, { path: parsed.pathname + parsed.search });
    assert.equal(res.status, 400, `refused: ${bad}`);
  }
});
