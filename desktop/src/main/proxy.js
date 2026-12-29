'use strict';
/**
 * Cinelab — loopback media proxy.
 *
 * Streaming hosts frequently require Referer/Origin headers and serve HLS
 * playlists whose segments only work from the playlist's context. Browsers
 * forbid setting those on <video>, so all media goes through
 * http://127.0.0.1:<port>/media?u=<url>&t=<token>&h=<base64url(json headers)>.
 *
 * - streams (mp4/mkv/dash/…): piped with Range support (seeking works)
 * - HLS playlists: fetched whole, rewritten so every segment/key/map URL is
 *   itself proxied (relative URLs resolved against the playlist URL)
 * - /transcode: piped through the bundled static ffmpeg — h264 copied, audio
 *   re-encoded to AAC (fragmented MP4). For containers Chromium cannot demux
 *   (MKV/AVI/TS…) and AC3/E-AC3/DTS tracks it cannot decode. Seek = restart
 *   with -ss offset; the client treats the stream as non-seekable.
 * - /local: serves a LOCAL media file (a download's staging .part or the finished
 *   file) to the app's own player with Range support, so an in-progress remux can
 *   be watched while it is still being written. Restricted to files under the
 *   configured download roots, media extensions only, token-gated like /media.
 *
 * Security model (the proxy listens only on 127.0.0.1, but any local process —
 * or any website open in a browser — can reach loopback, so it is not open):
 * - every /media request must carry the per-run random token (`t`), which is
 *   only handed to the renderer via the `proxy:media` IPC;
 * - Host must match 127.0.0.1/localhost on our port (blocks DNS-rebinding);
 * - Origin, when present, must come from the app itself (file:// / null /
 *   loopback) — arbitrary web origins are refused;
 * - the upstream URL — and every redirect hop on the way there — must be a
 *   public http(s) address; loopback/private/link-local targets are refused
 *   (SSRF guard). Explicitly-local media (/local, local /transcode inputs)
 *   is exempt;
 * - the upstream fetch gets a *header-only* timeout (no total stream timeout);
 *   when the client disconnects the upstream request is aborted.
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { buildFfmpegArgs, parseFfmpegDuration } = require('./transcode');

const HEADER_TIMEOUT_MS = 15000;
const MAX_TRANSCODES = 3;
const MAX_PLAYLIST_BYTES = 8 * 1024 * 1024; // 8 MB — real m3u8/MPD manifests are far smaller
const PLAYLIST_BODY_TIMEOUT_MS = 20000;
const MAX_REDIRECTS = 5;

/**
 * True when `hostname` is a loopback / private / link-local / otherwise
 * non-public address literal. DNS names are NOT resolved here — a public name
 * that resolves into a private range cannot be told apart without a lookup, so
 * this guard covers literal IPs (including IPv4-in-IPv6 and IPv6 loopback /
 * ULA / link-local) and the well-known localhost names.
 */
function isPrivateHostname(hostname) {
  const h = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h === 'ip6-localhost' || h === 'ip6-loopback') return true;
  // Dotted-quad IPv4 (the WHATWG URL parser has already normalised hex/octal/integer hosts).
  const m4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m4) {
    const a = Number(m4[1]);
    const b = Number(m4[2]);
    if (m4.slice(1).some((part) => Number(part) > 255)) return false; // not a real IPv4 address — a name
    if (a === 0 || a === 10 || a === 127 || a === 255) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT shared address space
    if (a === 169 && b === 254) return true; // link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  if (h.includes(':')) {
    if (h === '::' || h === '::1') return true;
    // IPv4-mapped IPv6, dotted-quad form (::ffff:127.0.0.1)
    const mappedDotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(h);
    if (mappedDotted) return isPrivateHostname(mappedDotted[1]);
    // IPv4-mapped IPv6, hextet form (::ffff:7f00:1)
    const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isPrivateHostname([hi >> 8, hi & 255, lo >> 8, lo & 255].join('.'));
    }
    const first = h.split(':')[0];
    const firstN = parseInt(first || '0', 16);
    if (Number.isFinite(firstN)) {
      if ((firstN & 0xfe00) === 0xfc00) return true; // fc00::/7 — unique-local
      if ((firstN & 0xffc0) === 0xfe80) return true; // fe80::/10 — link-local
    }
    return false;
  }
  return false;
}

function isPrivateTargetUrl(urlString) {
  try {
    const u = new URL(String(urlString));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
    return isPrivateHostname(u.hostname);
  } catch {
    return true;
  }
}

/**
 * fetch() that refuses to steer the request into a private/loopback network:
 * every redirect hop is validated before it is followed. Throws an error with
 * code PRIVATE_REDIRECT when a hop points at a non-public address, and
 * TOO_MANY_REDIRECTS past MAX_REDIRECTS. With allowPrivate set, the checks are
 * skipped (tests run local fixture servers).
 */
async function fetchChecked(url, options, { allowPrivate = false, maxRedirects = MAX_REDIRECTS } = {}) {
  let current = String(url);
  for (let hop = 0; ; hop++) {
    const res = await fetch(current, { ...options, redirect: 'manual' });
    const status = res.status;
    if (status >= 300 && status < 400) {
      const location = res.headers.get('location');
      if (!location) return { res, url: current }; // nothing to follow — the caller sees the 3xx
      let next;
      try { next = new URL(location, current).href; } catch {
        const err = new Error('Upstream redirected to an invalid URL');
        err.code = 'BAD_REDIRECT';
        throw err;
      }
      try { await res.body?.cancel(); } catch { /* release the connection before the next hop */ }
      if (!allowPrivate && isPrivateTargetUrl(next)) {
        const err = new Error('Refusing to follow a redirect to a private or loopback address');
        err.code = 'PRIVATE_REDIRECT';
        throw err;
      }
      if (hop + 1 >= maxRedirects) {
        const err = new Error('Too many redirects from upstream');
        err.code = 'TOO_MANY_REDIRECTS';
        throw err;
      }
      current = next;
      continue;
    }
    return { res, url: current };
  }
}

/** Resolve once the response drains OR the client goes away — never dangle on a dead peer. */
function waitForDrain(res) {
  return new Promise((resolve) => {
    const cleanup = () => {
      res.removeListener('drain', onDrain);
      res.removeListener('close', onClose);
    };
    const onDrain = () => { cleanup(); resolve(); };
    const onClose = () => { cleanup(); resolve(); };
    res.once('drain', onDrain);
    res.once('close', onClose);
  });
}

function proxify(url, headersB64, token) {
  return `/media?u=${encodeURIComponent(url)}${headersB64 ? `&h=${headersB64}` : ''}${token ? `&t=${token}` : ''}`;
}

function isPlaylistContent(contentType, target) {
  if (/mpegurl|x-mpegurl/i.test(contentType || '')) return true;
  return /\.m3u8(\?|$)/i.test(target || '');
}

function filterResponseHeaders(upstream, { playlist } = {}) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-cache',
  };
  const copy = [
    'content-type', 'content-length', 'accept-ranges', 'content-range',
    'etag', 'last-modified', 'content-disposition',
  ];
  // We request Accept-Encoding: identity, but a growing number of CDNs gzip anyway.
  // undici transparently decompresses, leaving Content-Length = COMPRESSED size while
  // we pipe DECOMPRESSED bytes — forwarding it corrupts every byte_range/read.
  const encoding = (upstream.headers.get('content-encoding') || '').trim().toLowerCase();
  const decompressedByUs = !!encoding && encoding !== 'identity';
  for (const name of copy) {
    if (decompressedByUs && (name === 'content-length')) continue;
    const value = upstream.headers.get(name);
    if (value) headers[name] = value;
  }
  if (playlist) {
    headers['content-type'] = 'application/vnd.apple.mpegurl';
    delete headers['content-length'];
  }
  return headers;
}

/**
 * Ask the origin for a single byte. Returns true when it answers 206 (byte ranges
 * supported → ffmpeg input seeking works). Definite HTTP answers are cached per origin
 * forever; network-error/timeout answers are also cached, but only briefly — some hosts
 * kill the probe's own connection, and re-probing on every seek doubles connection
 * pressure (and the 4 s wait) against a host that is already rate-limiting us.
 */
const rangeSupportCache = new Map(); // origin -> { ok, definitive, at }
const RANGE_PROBE_UNCERTAIN_TTL_MS = 2 * 60 * 1000;
function rangeSupportCached(target, headers, { allowPrivate = false } = {}) {
  let origin = null;
  try { origin = new URL(target).origin; } catch { origin = null; }
  if (origin) {
    const hit = rangeSupportCache.get(origin);
    if (hit && (hit.definitive || Date.now() - hit.at < RANGE_PROBE_UNCERTAIN_TTL_MS)) return Promise.resolve(hit.ok);
    rangeSupportCache.delete(origin);
  }
  return doProbeRangeSupport(target, headers, { allowPrivate }).then(({ ok, definitive }) => {
    if (origin) {
      if (rangeSupportCache.size >= 128) rangeSupportCache.clear();
      rangeSupportCache.set(origin, { ok, definitive, at: Date.now() });
    }
    return ok;
  });
}

async function doProbeRangeSupport(target, headers = {}, { timeoutMs = 4000, allowPrivate = false } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const { res } = await fetchChecked(target, {
      headers: Object.assign({}, headers, { Range: 'bytes=0-0' }),
      signal: ctl.signal,
    }, { allowPrivate });
    try { await res.body?.cancel(); } catch { /* we only wanted the status line */ }
    return { ok: res.status === 206, definitive: true };
  } catch {
    // Uncertain (network error/timeout/dropped connection) — fall FORWARD to the always-correct
    // output seek, never back to the input seek that is silently ignored on non-Range origins
    // and restarts the video from 00:00. Cached, but only for RANGE_PROBE_UNCERTAIN_TTL_MS.
    return { ok: false, definitive: false };
  } finally {
    clearTimeout(timer);
  }
}

const LOCAL_CONTENT_TYPES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mkv': 'video/x-matroska',
  '.webm': 'video/webm', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo',
  '.ts': 'video/mp2t', '.m2ts': 'video/mp2t', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.ogg': 'audio/ogg', '.opus': 'audio/opus', '.flac': 'audio/flac', '.wav': 'audio/wav',
};

/** Parse an HTTP Range header against `size`. Returns {start, end} or null (unsatisfiable). */
function parseRangeHeader(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m) return null;
  let start; let end;
  if (m[1] === '' && m[2] === '') return null;
  if (m[1] === '') { // suffix: last N bytes
    const n = Number(m[2]);
    if (!Number.isFinite(n) || n <= 0) return null;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end };
}

function safeTokenEqual(a, b) {
  const bufA = Buffer.from(String(a || ''));
  const bufB = Buffer.from(String(b || ''));
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

class MediaProxy {
  constructor(options = {}) {
    this.server = null;
    this.port = null;
    this.token = crypto.randomBytes(24).toString('base64url');
    this.headerTimeoutMs = Number.isFinite(options.headerTimeoutMs) ? options.headerTimeoutMs : HEADER_TIMEOUT_MS;
    // { ffmpegPath, spawnImpl? } — ffmpegPath null/'' → /transcode answers 503.
    this.transcode = options.transcode && options.transcode.ffmpegPath ? options.transcode : null;
    this.activeTranscodes = 0; // each one is a full ffmpeg process
    this.transcodeChildren = new Map(); // target -> Set<{child, release}> for the per-target retire path below
    // Fired once per transcode as soon as ffmpeg prints its input banner
    // ("Duration: HH:MM:SS.ss"), so the renderer can draw a real seek bar for
    // sources whose duration it cannot get any other way (piped fMP4, event HLS).
    this.onDuration = typeof options.onDuration === 'function' ? options.onDuration : null;
    // Fired when ffmpeg exits WITHOUT producing a single stdout byte — the renderer
    // needs this to explain a dead seek transcode (the 200 response has already
    // committed by then, so no 502/diagnostic can reach it otherwise).
    this.onTranscodeFail = typeof options.onTranscodeFail === 'function' ? options.onTranscodeFail : null;
    // Restriction roots for /local — directories whose media files may be served
    // (known download folders). A function is called lazily so construction order
    // does not matter; anything outside the roots is 403.
    this.localRootsOption = options.localRoots || [];
    // Test escape hatch: fixture servers live on 127.0.0.1, so the loopback/private
    // upstream guard can be disabled. Never set this in production — the renderer
    // talks to the proxy with mostly-untrusted provider URLs.
    this.allowPrivateUpstreams = options.allowPrivateUpstreams === true;
  }

  _localRoots() {
    const raw = typeof this.localRootsOption === 'function' ? this.localRootsOption() : this.localRootsOption;
    return (Array.isArray(raw) ? raw : [raw])
      .filter(Boolean)
      .map((root) => { try { return path.resolve(String(root)); } catch { return null; } })
      .filter(Boolean);
  }

  /**
   * Absolute media path inside a known download folder, or null. Shared by /local and
   * /transcode-local so the two can never drift apart: same token gate (callers do it),
   * same roots, same media-extension allowlist. A staging .part inherits the extension
   * of the real name before it.
   */
  _resolveLocalMediaPath(target) {
    if (typeof target !== 'string' || !target) return null;
    if (target.includes('://')) return null; // no scheme-bearing URLs, ever
    const resolved = path.resolve(target);
    const roots = this._localRoots();
    const inside = roots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
    if (!inside) return null;
    let ext = path.extname(resolved).toLowerCase();
    if (ext === '.part') ext = path.extname(resolved.slice(0, -'.part'.length)).toLowerCase();
    if (!LOCAL_CONTENT_TYPES[ext]) return null;
    let st = null;
    try { st = fs.statSync(resolved); } catch { return null; }
    if (!st.isFile()) return null;
    return { resolved, size: st.size, ext };
  }

  /** /local URL for an absolute file path (same token gate as /media). */
  localUrlFor(target) {
    return `http://127.0.0.1:${this.port}/local?p=${Buffer.from(String(target)).toString('base64url')}&t=${this.token}`;
  }

  registerTranscodeChild(target, child, release) {
    let set = this.transcodeChildren.get(target);
    if (!set) { set = new Set(); this.transcodeChildren.set(target, set); }
    set.add({ child, release });
  }

  unregisterTranscodeChild(target, child) {
    const set = this.transcodeChildren.get(target);
    if (!set) return;
    for (const entry of [...set]) {
      if (entry.child === child) set.delete(entry);
    }
    if (set.size === 0) this.transcodeChildren.delete(target);
  }

  /**
   * A seek restart abandons the stream it replaces (the renderer aborts the old media
   * request, but the browser's abort is asynchronous). Without this, the old child keeps
   * pinning a slot against MAX_TRANSCODES while the new request arrives — repeated seeks
   * filled the cap and 429'd, which the player surfaced as a fatal video error. Retire
   * same-target in-flight children immediately instead.
   */
  retireAbandonedTranscodes(target) {
    const set = this.transcodeChildren.get(target);
    if (!set || set.size === 0) return;
    for (const entry of [...set]) {
      try { entry.release(); } catch { /* release must never throw */ }
      try { entry.child.kill('SIGKILL'); } catch { /* already gone */ }
    }
    this.transcodeChildren.delete(target);
  }

  /** URL for the /transcode route (same token gate as /media). */
  transcodeUrlFor(target, headers, ssSec, opts) {
    const h = headers && Object.keys(headers).length
      ? Buffer.from(JSON.stringify(headers)).toString('base64url')
      : '';
    const ss = Number.isFinite(Number(ssSec)) && Number(ssSec) > 0 ? Math.floor(Number(ssSec)) : 0;
    const a = opts && Number.isInteger(opts.audioIndex) && opts.audioIndex > 0 && opts.audioIndex <= 15 && opts.audioIndex === Math.floor(opts.audioIndex)
      ? `&a=${Math.floor(opts.audioIndex)}`
      : '';
    const venc = opts && opts.reEncodeVideo ? '&venc=1' : '';
    return `http://127.0.0.1:${this.port}/transcode?u=${encodeURIComponent(target)}&ss=${ss}${h ? `&h=${h}` : ''}${a}${venc}&t=${this.token}`;
  }

  start() {
    if (this.server) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this._handle(req, res).catch((err) => {
          if (res.destroyed || res.writableEnded) return; // client went away — do not write after close
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          res.end(`Upstream error: ${err && err.message ? err.message : err}`);
        });
      });
      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve(this.port);
      });
    });
  }

  /**
   * Kill every ffmpeg child still running for /transcode and wait for nothing.
   * Called on app shutdown so no sidecar process outlives the app.
   */
  stop() {
    for (const target of [...this.transcodeChildren.keys()]) {
      this.retireAbandonedTranscodes(target); // SIGKILLs each child and releases its slot
    }
    if (this.server) {
      this.server.close();
      this.server = null;
      this.port = null;
    }
  }

  urlFor(target, headers) {
    const h = headers && Object.keys(headers).length
      ? Buffer.from(JSON.stringify(headers)).toString('base64url')
      : '';
    return `http://127.0.0.1:${this.port}${proxify(target, h, this.token)}`;
  }

  /** DNS-rebinding guard: Host must name the loopback endpoint we bound. */
  _hostAllowed(req) {
    const host = req.headers.host;
    if (!host) return true; // HTTP/1.0-style request without Host — nothing to rebind against
    const expected127 = `127.0.0.1:${this.port}`;
    const expectedLocal = `localhost:${this.port}`;
    return host === expected127 || host === expectedLocal;
  }

  /** App-only guard: reject cross-origin requests from arbitrary web pages. */
  _originAllowed(req) {
    const origin = req.headers.origin;
    if (!origin || origin === 'null') return true; // media fetches from file:// / blob pages send null
    try {
      const u = new URL(origin);
      if (u.protocol === 'file:') return true;
      return u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    } catch {
      return false;
    }
  }

  async _handle(req, res) {
    if (!this._hostAllowed(req)) { res.writeHead(403); return res.end('forbidden host'); }
    if (!this._originAllowed(req)) { res.writeHead(403); return res.end('forbidden origin'); }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/media') return this._serveMedia(req, res, url);
    if (url.pathname === '/local') return this._serveLocal(req, res, url);
    if (url.pathname === '/transcode') return this._serveTranscode(req, res, url);
    if (url.pathname === '/ping') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    res.writeHead(404); res.end('not found');
  }

  /**
   * Pipe the target through ffmpeg as fragmented MP4 with AAC audio.
   * Non-seekable 200 stream: the client re-requests with ?ss=<sec> to seek.
   * If ffmpeg dies before producing a single byte, 502 with the stderr tail.
   */
  async _serveTranscode(req, res, url) {
    if (!safeTokenEqual(url.searchParams.get('t'), this.token)) {
      res.writeHead(403);
      return res.end('forbidden');
    }
    const target = url.searchParams.get('u');
    const localMedia = target && !/^https?:\/\//i.test(target) ? this._resolveLocalMediaPath(target) : null;
    if (!target || (!/^https?:\/\//i.test(target) && !localMedia)) {
      res.writeHead(400); return res.end('invalid url or path');
    }
    // A local ffmpeg input is the RESOLVED path, never the raw query value.
    const input = localMedia ? localMedia.resolved : target;
    // SSRF guard — the URL comes from provider plugins, not from the user.
    if (!localMedia && !this.allowPrivateUpstreams && isPrivateTargetUrl(input)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('refused: private or loopback upstream');
    }
    if (!this.transcode) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      return res.end('transcode unavailable');
    }
    const headersB64 = url.searchParams.get('h') || '';
    let headers = {};
    if (headersB64) {
      try { headers = JSON.parse(Buffer.from(headersB64, 'base64url').toString('utf8')); } catch { headers = {}; }
    }
    this.retireAbandonedTranscodes(input);
    if (this.activeTranscodes >= MAX_TRANSCODES) {
      res.writeHead(429, { 'Content-Type': 'text/plain' });
      return res.end('too many transcodes running');
    }
    const ss = Number(url.searchParams.get('ss') || '0');
    const offset = Number.isFinite(ss) && ss > 0 ? Math.floor(ss) : 0;
    const audioRaw = Number(url.searchParams.get('a') || '0');
    const audioIndex = Number.isInteger(audioRaw) && audioRaw >= 0 && audioRaw <= 15 ? audioRaw : 0;
    const reEncodeVideo = url.searchParams.get('venc') === '1';
    // Pre-flight the redirect chain so ffmpeg is not steered into a private
    // network (it fetches independently of this process). Redirect-hop
    // violations refuse the transcode; plain network failures do not —
    // ffmpeg's own error path reports those better than a pre-flight can.
    // Skipped under the test escape hatch (allowPrivateUpstreams): fixtures
    // live on loopback and no-network environments must not pay for probes.
    if (!localMedia && !this.allowPrivateUpstreams) {
      const preCtl = new AbortController();
      const preTimer = setTimeout(() => preCtl.abort(new Error('pre-flight timed out')), this.headerTimeoutMs);
      try {
        // Range keeps the probe cheap; ffmpeg still opens its own connection.
        const preHeaders = Object.assign({ Range: 'bytes=0-0' }, headers);
        const { res: preRes } = await fetchChecked(input, { headers: preHeaders, signal: preCtl.signal }, { allowPrivate: this.allowPrivateUpstreams });
        try { await preRes.body?.cancel(); } catch { /* release the socket */ }
      } catch (err) {
        if (err && (err.code === 'PRIVATE_REDIRECT' || err.code === 'TOO_MANY_REDIRECTS' || err.code === 'BAD_REDIRECT')) {
          res.writeHead(403, { 'Content-Type': 'text/plain' });
          return res.end(`refused: ${err.message}`);
        }
        // Unreachable/flaky origin — proceed; ffmpeg will fail and sendFail() reports it.
      } finally {
        clearTimeout(preTimer);
      }
    }
    // Seek restarts: decide between fast input seeking and always-correct output seeking.
    // Local files always keep input seeking — the file protocol seeks natively.
    let outputSeek = false;
    if (offset > 0 && !localMedia) {
      outputSeek = !(await rangeSupportCached(input, headers, { allowPrivate: this.allowPrivateUpstreams }));
    }
    const args = buildFfmpegArgs({ url: input, headers, ss: offset, audioIndex, reEncodeVideo, outputSeek });
    const spawnImpl = this.transcode.spawnImpl || spawn;
    let child;
    try {
      child = spawnImpl(this.transcode.ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      res.writeHead(503, { 'Content-Type': 'text/plain' });
      return res.end(`transcode unavailable: ${err && err.message ? err.message : err}`);
    }

    this.activeTranscodes += 1;
    let counted = true;
    const release = () => {
      if (!counted) return;
      counted = false;
      this.activeTranscodes = Math.max(0, this.activeTranscodes - 1);
      this.unregisterTranscodeChild(input, child);
    };
    child.on('close', release);
    child.on('error', release);
    this.registerTranscodeChild(input, child, release);
    let stderrTail = '';
    let durationReported = false;
    let firstByte = false;
    const reportFail = () => {
      if (firstByte) return; // ffmpeg got far enough to produce bytes — nothing to report
      firstByte = true;      // report once per transcode
      try { if (this.onTranscodeFail) this.onTranscodeFail({ target: input, offset, tail: stderrTail }); } catch { /* diagnostics must never break the response */ }
    };
    child.stderr && child.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d).slice(-4000);
      noteBanner(stderrTail);
      if (!durationReported && this.onDuration) {
        // Parse the ACCUMULATED tail — the banner line can be split across chunks.
        const durationSec = parseFfmpegDuration(stderrTail);
        if (durationSec !== null && durationSec > 0) {
          durationReported = true;
          try { this.onDuration(input, durationSec); } catch { /* telemetry must never kill playback */ }
        }
      }
    });
    // The client going away (closing the player, seeking via restart) kills ffmpeg.
    let clientGone = false;
    res.on('close', () => { clientGone = true; try { child.kill('SIGKILL'); } catch { /* already gone */ } });

    let responded = false;
    // ffmpeg exited for any reason — the flush timer must not speak afterwards,
    // or a dead transcode could still get its empty 200 committed.
    let ffmpegSettled = false;
    let bannerSeen = false;
    const writeOkHead = () => {
      if (responded || ffmpegSettled) return; // dead ffmpeg must never get its empty 200
      responded = true;
      res.writeHead(200, {
        'Content-Type': 'video/mp4',
        'Cache-Control': 'no-store',
        'Accept-Ranges': 'none',
        'Access-Control-Allow-Origin': '*',
      });
      try { res.flushHeaders(); } catch { /* socket may already be gone */ }
    };
    const sendFail = () => {
      reportFail();
      if (responded) return;
      responded = true;
      const tail = stderrTail.split(/\r?\n/).filter((l) => l.trim()).slice(-1)[0] || 'no output from ffmpeg';
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end(`Transcode failed: ${tail}`);
    };
    // Flush 200 headers quickly — an output-seek restart can legitimately sit before its
    // first frame for minutes (decode-and-discard from byte 0), and Chromium's media stack
    // kills headerless responses, which surfaced as "player loads forever then errors" on
    // 1080p. Two guards keep that optimization from committing an empty 200 over a dead
    // input: (1) the moment ffmpeg prints its input banner (proof the input opened), the
    // 200 is sent immediately instead of waiting for the 1 s tick; (2) the 1 s tick itself
    // refuses to write once ffmpeg has exited. A remote input that 403s or times out before
    // its banner now gets a 502 with the stderr tail instead of an empty 200.
    const flushTimer = setTimeout(() => { if (!ffmpegSettled) writeOkHead(); }, 1000);
    const clearFlush = () => clearTimeout(flushTimer);
    const noteBanner = (tail) => {
      if (bannerSeen) return;
      if (/Input #\d|Duration:/.test(tail)) {
        bannerSeen = true;
        clearFlush();
        writeOkHead();
      }
    };
    const handleSettled = () => { clearFlush(); ffmpegSettled = true; };

    try {
      child.stdout.on('data', (chunk) => {
        if (clientGone || ffmpegSettled) return;
        firstByte = true;
        clearFlush();
        writeOkHead();
        if (!res.write(chunk)) {
          // bounded backpressure: pause ffmpeg until the client drains
          child.stdout.pause();
          waitForDrain(res).then(() => { try { child.stdout.resume(); } catch { /* gone */ } });
        }
      });
      child.stdout.on('error', () => { handleSettled(); if (clientGone) return; if (!responded) sendFail(); else if (!res.writableEnded) res.end(); reportFail(); });
      child.on('error', () => { handleSettled(); if (clientGone) return; if (!responded) sendFail(); else if (!res.writableEnded) res.end(); reportFail(); });
      child.on('close', () => { handleSettled(); if (clientGone) return; if (!responded) sendFail(); else if (!res.writableEnded) res.end(); reportFail(); });
    } catch {
      clearFlush();
      ffmpegSettled = true;
      sendFail();
    }
  }

  /**
   * Serve a local media file to the app's own player. The file is read with Range
   * support and NO caching (a growing .part must reflect the bytes on disk), capped
   * to the download roots and known media extensions. Growing fMP4 prefixes are the
   * whole point: the app can play the first N seconds of a download while the rest
   * is still being written.
   */
  async _serveLocal(req, res, url) {
    if (!safeTokenEqual(url.searchParams.get('t'), this.token)) {
      res.writeHead(403);
      return res.end('forbidden');
    }
    let target = null;
    try { target = Buffer.from(url.searchParams.get('p') || '', 'base64url').toString('utf8'); } catch { target = null; }
    const media = this._resolveLocalMediaPath(target);
    if (!media) {
      // Distinguish "outside the sandbox" from "inside but unusable" for the error body.
      const resolved = target ? path.resolve(target) : null;
      const roots = this._localRoots();
      const inside = resolved && roots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
      if (resolved && !inside) { res.writeHead(403); return res.end('path outside known download folders'); }
      if (resolved && inside) {
        let ext = path.extname(resolved).toLowerCase();
        if (ext === '.part') ext = path.extname(resolved.slice(0, -'.part'.length)).toLowerCase();
        if (!LOCAL_CONTENT_TYPES[ext]) { res.writeHead(415); return res.end('unsupported media type'); }
        res.writeHead(404); return res.end('not found');
      }
      res.writeHead(400); return res.end('invalid path');
    }
    const resolved = media.resolved;
    const ext = media.ext;
    const type = LOCAL_CONTENT_TYPES[ext];
    const size = media.size;
    const rangeHeader = req.headers.range;
    const range = rangeHeader ? parseRangeHeader(rangeHeader, size) : null;
    if (rangeHeader && !range) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return res.end();
    }
    const start = range ? range.start : 0;
    const end = range ? range.end : Math.max(0, size - 1);
    const headers = {
      'Content-Type': type,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(end - start + 1),
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Content-Disposition': 'inline',
    };
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(resolved, { start, end });
    stream.on('error', () => { try { res.destroy(); } catch { /* already gone */ } });
    stream.pipe(res);
  }

  async _serveMedia(req, res, url) {
    if (!safeTokenEqual(url.searchParams.get('t'), this.token)) {
      res.writeHead(403);
      return res.end('forbidden');
    }
    const target = url.searchParams.get('u');
    if (!target || !/^https?:\/\//i.test(target)) {
      res.writeHead(400); return res.end('invalid url');
    }
    const headersB64 = url.searchParams.get('h') || '';
    let headers = {};
    if (headersB64) {
      try { headers = JSON.parse(Buffer.from(headersB64, 'base64url').toString('utf8')); } catch { headers = {}; }
    }
    if (req.headers.range) headers.Range = req.headers.range;
    if (!headers['user-agent'] && !headers['User-Agent']) {
      headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    }
    if (!headers['accept-encoding'] && !headers['Accept-Encoding']) {
      headers['Accept-Encoding'] = 'identity';
    }

    // Abort the upstream when the *headers* have not arrived in time — and
    // never during a healthy (possibly hours-long) body stream. The timer is
    // cleared as soon as fetch resolves; the signal also fires when the client
    // disconnects, so a closed player stops the upstream load. Redirect hops
    // are validated one by one — the bridge-provider URLs this endpoint serves
    // are untrusted, and a redirect into a private network would leak the
    // request (and its signed headers) to services on this machine.
    if (!this.allowPrivateUpstreams && isPrivateTargetUrl(target)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      return res.end('refused: private or loopback upstream');
    }
    const controller = new AbortController();
    const headerTimer = setTimeout(
      () => controller.abort(new Error(`Upstream headers timed out after ${this.headerTimeoutMs}ms`)),
      this.headerTimeoutMs,
    );
    res.on('close', () => controller.abort(new Error('Client disconnected')));
    let upstream;
    let upstreamUrl = target;
    try {
      const checked = await fetchChecked(target, { headers, signal: controller.signal }, { allowPrivate: this.allowPrivateUpstreams });
      upstream = checked.res;
      upstreamUrl = checked.url; // final URL after any redirects — used for playlist resolution
    } catch (err) {
      if (err && (err.code === 'PRIVATE_REDIRECT' || err.code === 'TOO_MANY_REDIRECTS' || err.code === 'BAD_REDIRECT')) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end(`refused: ${err.message}`);
      }
      throw err;
    } finally {
      clearTimeout(headerTimer);
    }

    const playlistish = isPlaylistContent(upstream.headers.get('content-type'), upstreamUrl);
    if (playlistish && upstream.ok) {
      // Bounded body read with its own abort timer — upstream already answered with
      // headers, but a body that never arrives must not hang the player request forever,
      // and a multi-GB “playlist” must not fill renderer memory either.
      const bodyTimer = setTimeout(() => controller.abort(new Error(`Upstream playlist timed out after ${PLAYLIST_BODY_TIMEOUT_MS}ms`)), PLAYLIST_BODY_TIMEOUT_MS);
      let text;
      try {
        // Read with a hard cap — text() would buffer without limit.
        const reader = upstream.body.getReader();
        const chunks = [];
        let total = 0;
        let tooLarge = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > MAX_PLAYLIST_BYTES) { tooLarge = true; try { await reader.cancel(); } catch { /* ignore */ } break; }
          chunks.push(Buffer.from(value));
        }
        if (tooLarge) {
          clearTimeout(bodyTimer);
          res.writeHead(502, { 'Content-Type': 'text/plain' });
          return res.end('Upstream playlist is too large');
        }
        text = Buffer.concat(chunks).toString('utf8');
      } finally {
        clearTimeout(bodyTimer);
      }
      const rewritten = rewritePlaylist(text, upstreamUrl, headersB64, this.token);
      res.writeHead(200, filterResponseHeaders(upstream, { playlist: true }));
      return res.end(rewritten);
    }
    if (playlistish) {
      // Error page from the origin (404/500…) — forward it verbatim instead of
      // “rewriting” an HTML error body into a playlist the player cannot parse.
      const errHeaders = filterResponseHeaders(upstream);
      if (errHeaders['content-length']) delete errHeaders['content-length']; // body may have been decompressed in transit
      res.writeHead(upstream.status, errHeaders);
      if (!upstream.body) return res.end();
      try {
        const text = await upstream.text();
        return res.end(text);
      } catch { return res.end(); }
    }

    res.writeHead(upstream.status, filterResponseHeaders(upstream));
    if (!upstream.body) return res.end();
    // web stream -> node response
    const reader = upstream.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (res.destroyed || res.writableEnded) break; // client went away — stop the upstream read
        if (!res.write(Buffer.from(value))) {
          // Resolves on drain OR on client close — a dead peer must not hang the loop.
          await waitForDrain(res);
          if (res.destroyed || res.writableEnded) break;
        }
      }
    } finally {
      res.end();
    }
  }
}

/** Rewrite an m3u8 so every referenced URL goes through the proxy again. */
function rewritePlaylist(text, baseUrl, headersB64, token) {
  const lines = String(text).split(/\r?\n/);
  const out = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) { out.push(line); continue; }
    if (trimmed.startsWith('#')) {
      if (/URI="/.test(line)) {
        out.push(line.replace(/URI="([^"]+)"/g, (_, uri) => {
          try { return `URI="${proxify(new URL(uri, baseUrl).href, headersB64, token)}"`; } catch { return `URI="${uri}"`; }
        }));
      } else {
        out.push(line);
      }
      continue;
    }
    try {
      out.push(proxify(new URL(trimmed, baseUrl).href, headersB64, token));
    } catch {
      out.push(line);
    }
  }
  return out.join('\n');
}

module.exports = {
  MediaProxy,
  rewritePlaylist,
  proxify,
  safeTokenEqual,
  HEADER_TIMEOUT_MS,
  isPrivateHostname,
  isPrivateTargetUrl,
  _internal: { fetchChecked, waitForDrain },
};
