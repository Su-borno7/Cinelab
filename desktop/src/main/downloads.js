'use strict';
const STALL_KILL_MS = 90 * 1000;   // HLS/DASH jobs that receive no bytes and no out_time_us for this long are dead
const PLAYLIST_SNIFF_BYTES = 512 * 1024; // enough to hold even a movie-length m3u8 / MPD manifest
const fmtMb = (bytes) => `${Math.floor((Number(bytes) || 0) / (1024 * 1024))} MB`;
/**
 * Cinelab — download manager.
 * Direct media files (mp4/mkv/webm/mp3/…) are downloaded straight to disk with progress.
 * HLS (.m3u8) and DASH (.mpd) links are remuxed to MP4 with the bundled ffmpeg
 * (`-c copy`, no re-encode, via the `ffmpeg` job flag) — see _runRemux.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const { once } = require('events');
const { buildRemuxArgs, parseFfmpegDuration } = require('./transcode');
const { runSegmented } = require('./segmented');
const { etagsMatch, lastModifiedMatches } = require('./validators');

const MAX_CONCURRENT = 2;
const DISPLAY_NAME_MAX = 120;

/** Sum #EXTINF durations in an HLS media playlist (VOD only) → seconds | null. */
function parseM3u8Duration(text) {
  if (!/#EXTM3U/.test(text)) return null;
  let total = 0;
  const re = /#EXTINF:([0-9]+(?:\.[0-9]+)?)/g;
  let m;
  while ((m = re.exec(text)) !== null) total += Number(m[1]);
  return total > 0 ? total : null;
}

/** MPD mediaPresentationDuration="PT2H25M10.5S" → seconds | null. */
function parseMpdDuration(text) {
  const m = /mediaPresentationDuration="PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?"/.exec(text);
  if (!m) return null;
  const total = (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  return total > 0 ? total : null;
}

/**
 * Verify the origin re-presented a validator matching the job's — i.e. the staged
 * bytes we already hold are from the SAME representation the server is now serving.
 * This is the only append-resume gate besides offset/total bookkeeping: byte offsets
 * and total size are never proof of identity. False when the job carries no usable
 * validator to begin with, or the origin stopped echoing one.
 */
function responseMatchesJob(job, res) {
  const resEtag = res.headers.get('etag');
  const resLastModified = res.headers.get('last-modified');
  if (job.etag) {
    if (resEtag) return etagsMatch(job.etag, resEtag);
    if (job.lastModified && resLastModified) return lastModifiedMatches(job.lastModified, resLastModified);
    return false; // the job pinned an etag but the origin stopped echoing one — unverifiable
  }
  if (job.lastModified) return lastModifiedMatches(job.lastModified, resLastModified);
  return false; // nothing on the job side to verify against — never append
}

/** Close a WriteStream and wait until the fd is really gone; safe on a stream whose open is still pending. */
function closeWriteStream(file) {
  return new Promise((resolve) => {
    if (!file) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    file.once('close', finish);
    file.once('error', finish);
    setTimeout(finish, 1000).unref();
    file.destroy();
  });
}
const MAX_PERSISTED_JOBS = 150; // oldest finished jobs are dropped from the on-disk registry
const SAVE_DEBOUNCE_MS = 400;
const INTERRUPT_ERROR = 'Interrupted by app restart';

// Transient-failure auto-retry: up to two re-queues per job, with backoff,
// before the job is surfaced as failed. Retrying a 404 or an HLS rejection
// would just fail again, so those never qualify.
const AUTO_RETRY_DELAYS_MS = [2000, 6000];
function isTransientDownloadError(err) {
  const msg = String((err && err.message) || err || '').toLowerCase();
  const http = /http (\d{3})/.exec(msg);
  if (http) {
    const code = Number(http[1]);
    // 4xx (and unexpected-resuming oddities) are permanent — retrying will not help.
    return code === 429 || code >= 500;
  }
  // ffmpeg-level failures that will never succeed on retry (bad container, DRM,
  // unsupported codec, promptly-dead input). Network kills (connection reset,
  // reconnect storms) still read as transient.
  if (/invalid data|matches no streams|moov atom not found|unknown format|invalid argument|unsupported codec|bitstream filter|\bdrm\b|encrypted|could not find tag|not available in this build|cannot be downloaded directly/i.test(msg)) return false;
  // Network/stream failures (fetch rejects, connection resets, socket hang-ups,
  // incomplete downloads) are transient by nature.
  return true;
}

function sanitizeFileName(name) {
  return String(name || 'download')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, DISPLAY_NAME_MAX) || 'download';
}

function extensionFromUrl(url, fallback = '.mp4') {
  try {
    const pathname = new URL(url).pathname;
    const ext = path.extname(pathname);
    return /^\.[A-Za-z0-9]{2,5}$/.test(ext) ? ext : fallback;
  } catch {
    return fallback;
  }
}

class DownloadManager {
  /**
   * @param {object} opts
   *   getDownloadDir: () => absolute folder path
   *   onUpdate: (job) => void — fired on every visible change
   *   stateFile: path for the persisted job registry — omit for memory-only (tests)
   *   autoRetryDelays: backoff schedule for transient failures (ms)
   *   getFfmpegPath: () => absolute ffmpeg binary for HLS/DASH remux jobs (default: PATH lookup disabled)
   *   spawnImpl: child_process.spawn — injectable for tests
   */
  constructor({ getDownloadDir, onUpdate, stateFile = null, autoRetryDelays = AUTO_RETRY_DELAYS_MS, getFfmpegPath = null, spawnImpl = spawn }) {
    this.getDownloadDir = getDownloadDir;
    this.onUpdate = onUpdate || (() => {});
    this.stateFile = stateFile;
    this.autoRetryDelays = Array.isArray(autoRetryDelays) && autoRetryDelays.length ? autoRetryDelays : AUTO_RETRY_DELAYS_MS;
    this.getFfmpegPath = typeof getFfmpegPath === 'function' ? getFfmpegPath : () => null;
    this.spawnImpl = spawnImpl;
    this.jobs = new Map(); // id -> job
    this.reservedPaths = new Set(); // paths claimed by live/restored jobs — collision-free enqueue
    // Ownership tokens for claimed paths: a cancelled job can finish unwinding AFTER
    // remove() freed the path and a new job re-claimed it — the old job's async cleanup
    // must never delete the new job's staging file. A claim bumps the token; a claim by a
    // later job overwrites it; stale entries are bounded by the number of distinct paths.
    this.pathTokens = new Map();
    this._pathTokenSeq = 0;
    this.active = 0;
    this._saveTimer = null;
    this._restore();
  }

  _claimPath(filePath) {
    const key = path.resolve(filePath);
    this.reservedPaths.add(key);
    this._pathTokenSeq += 1;
    this.pathTokens.set(key, this._pathTokenSeq);
    return this._pathTokenSeq;
  }

  /** True when job still owns its .part staging path — false after a later claim took it. */
  _ownsPartPath(job) {
    if (!job || job.pathToken == null) return true; // legacy job without a token — preserve old behavior
    return this.pathTokens.get(path.resolve(job.filePath)) === job.pathToken;
  }

  _unlinkPartIfOwned(job, partPath) {
    if (!this._ownsPartPath(job)) return;
    try { fs.unlinkSync(partPath); } catch { /* ignore */ }
  }

  // ---- persistence ---------------------------------------------------------
  _restore() {
    if (!this.stateFile) return;
    let raw = null;
    try {
      raw = fs.readFileSync(this.stateFile, 'utf8');
    } catch (err) {
      if (err && err.code !== 'ENOENT') this._moveAside(err);
      return;
    }
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      this._moveAside(err);
      return;
    }
    const entries = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.jobs) ? parsed.jobs : []);
    for (const e of entries) {
      if (!e || typeof e.id !== 'string' || typeof e.filePath !== 'string' || typeof e.url !== 'string') continue;
      const status = (e.status === 'downloading' || e.status === 'queued') ? 'interrupted' : e.status;
      const job = {
        id: e.id, name: typeof e.name === 'string' ? e.name : 'download', url: e.url,
        headers: e.headers && typeof e.headers === 'object' ? e.headers : {},
        proxyBase: typeof e.proxyBase === 'string' ? e.proxyBase : undefined,
        filePath: e.filePath, progress: Number(e.progress) || 0,
        receivedBytes: Number(e.receivedBytes) || 0,
        etag: typeof e.etag === 'string' ? e.etag : null,
        lastModified: typeof e.lastModified === 'string' ? e.lastModified : null,
        totalBytes: Number.isFinite(e.totalBytes) ? e.totalBytes : null,
        status, error: status === 'interrupted' ? INTERRUPT_ERROR : (e.error || null),
        createdAt: Number(e.createdAt) || Date.now(),
        ffmpeg: e.ffmpeg === true ? true : undefined,
        resume: e.resume && typeof e.resume === 'object' ? e.resume : null,
        speedBps: 0,
      };
      job.pathToken = this._claimPath(job.filePath);
      this.jobs.set(job.id, job);
    }
  }

  _moveAside(cause) {
    try {
      const backup = `${this.stateFile}.corrupt-${Date.now()}`;
      fs.renameSync(this.stateFile, backup);
      console.warn(`[downloads] could not parse ${this.stateFile} (${cause && cause.message ? cause.message : cause}); moved aside to ${backup}`);
    } catch (err) {
      console.warn('[downloads] could not persist/restore download registry:', err && err.message ? err.message : err);
    }
  }

  /** Debounced write of the registry; flushes synchronously on terminal states. */
  _save({ flush = false } = {}) {
    if (!this.stateFile) return;
    const write = () => {
      this._saveTimer = null;
      try {
        const jobs = [...this.jobs.values()]
          .map(({ controller, fileRef, cancelled, powerInterrupted, child, pathToken, inFlight, pendingRetry, ...rest }) => rest)
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, MAX_PERSISTED_JOBS);
        fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
        const tmp = `${this.stateFile}.tmp-${process.pid}`;
        fs.writeFileSync(tmp, JSON.stringify(jobs, null, 2));
        fs.renameSync(tmp, this.stateFile);
      } catch (err) {
        console.warn('[downloads] could not save download registry:', err && err.message ? err.message : err);
      }
    };
    if (flush) {
      if (this._saveTimer) { clearTimeout(this._saveTimer); }
      write();
      return;
    }
    if (this._saveTimer) return;
    this._saveTimer = setTimeout(write, SAVE_DEBOUNCE_MS);
    if (this._saveTimer.unref) this._saveTimer.unref();
  }

  /** Synchronous flush for app shutdown — also makes sure no ffmpeg remux outlives the app. */
  flush() {
    for (const job of this.jobs.values()) {
      if (!job.child) continue; // only remux jobs carry an ffmpeg child
      // Mark interrupted (as with sleep) so a quit mid-remux resumes cleanly
      // instead of surfacing as a failure, and SIGKILL the encoder.
      job.powerInterrupted = true;
      try { job.child.kill('SIGKILL'); } catch { /* already gone */ }
    }
    this._save({ flush: true });
  }

  /** Listener fan-out + registry write. */
  _emit(job) {
    this._save();
    this.onUpdate(job);
  }

  list() {
    // Never ship live handles over IPC — jobs are cloned for the renderer and
    // for downloads:update broadcasts, and internals (controller, stream) are
    // not serialisable data.
    return [...this.jobs.values()]
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ controller, fileRef, cancelled, powerInterrupted, child, resume, ...job }) => job);
  }

  enqueue({ name, url, headers, referer, proxyBase, provider, ffmpeg }) {
    const id = crypto.randomUUID();
    const dir = this.getDownloadDir();
    fs.mkdirSync(dir, { recursive: true });
    const safe = sanitizeFileName(name);
    // Remux jobs always land in an MP4 container regardless of the playlist URL.
    // If the caller already put the extension in the name, don't double it up.
    const ext = ffmpeg ? '.mp4' : extensionFromUrl(url);
    const fileBase = new RegExp(`${ext.replace('.', '\\.')}$`, 'i').test(safe) ? safe : safe + ext;
    let filePath = path.join(dir, fileBase);
    if (fs.existsSync(filePath) || this.reservedPaths.has(path.resolve(filePath))) {
      const stem = fileBase.slice(0, fileBase.length - ext.length);
      filePath = path.join(dir, `${stem}-${id.slice(0, 8)}${ext}`);
    }
    const pathToken = this._claimPath(filePath);
    const job = {
      id, name: safe, url, headers: headers || (referer ? { Referer: referer } : {}),
      pathToken,
      proxyBase, provider: typeof provider === 'string' ? provider : undefined,
      filePath, progress: 0, receivedBytes: 0, etag: null, lastModified: null, totalBytes: null,
      status: 'queued', error: null, createdAt: Date.now(),
      ffmpeg: ffmpeg === true ? true : undefined,
    };
    this.jobs.set(id, job);
    this._emit(job);
    this._pump();
    return job;
  }

  cancel(id) {
    const job = this.jobs.get(id);
    if (!job) return { ok: false };
    job.cancelled = true;
    // Flip the status SYNCHRONOUSLY — a big BDIX download on a wedged socket
    // can take a while for the abort to unwind, and until then the UI kept
    // showing "downloading", which made the cancel button look dead. Queued
    // jobs already behaved this way; now every active status does too.
    if (job.status !== 'done') job.status = 'cancelled';
    if (job.controller) job.controller.abort();
    // ffmpeg remux jobs die through the child process (abort → SIGKILL via the
    // listener installed in _runRemux; belt-and-braces here too).
    if (job.child) {
      try { job.child.kill('SIGKILL'); } catch { /* best effort */ }
    }
    // Destroying the write stream wakes a loop parked on backpressure
    // (once(file, 'drain')) — abort() alone can't reach that await, which is
    // why a cancel could appear to do nothing until the disk happened to drain.
    if (job.fileRef) {
      try { job.fileRef.destroy(new Error('cancelled')); } catch { /* best effort */ }
    }
    this._emit(job);
    this._pump();
    return { ok: true };
  }

  remove(id, { deleteFile = false } = {}) {
    const job = this.jobs.get(id);
    if (!job) return { ok: true };
    // An active/queued job has to be cancelled first — then it is removed from
    // the list like any other entry. (Previously this returned after cancel(),
    // leaving a cancelled entry behind that needed a second removal.)
    if (job.status === 'downloading' || job.status === 'queued') this.cancel(id);
    this.jobs.delete(id);
    this.reservedPaths.delete(path.resolve(job.filePath));
    // NB: pathTokens entry is deliberately KEPT — the removed job's async unwind still
    // runs and checks _ownsPartPath before touching the .part file; a new job claiming
    // the same path overwrites the token, which is what protects the new partial file.
    if (deleteFile && job.filePath) {
      for (const target of [job.filePath, `${job.filePath}.part`]) {
        try { if (fs.existsSync(target)) fs.unlinkSync(target); } catch { /* ignore */ }
      }
    }
    this._emit({ id, status: 'removed' });
    this._save({ flush: true });
    return { ok: true };
  }

  /** Re-queue a broken/interrupted/cancelled job from scratch. Done jobs are left alone. */
  retry(id) {
    const job = this.jobs.get(id);
    if (!job) return { ok: false, error: 'Unknown download' };
    if (job.status === 'downloading' || job.status === 'queued') return { ok: false, error: 'Already running' };
    if (job.inFlight) {
      // Cancel flips the status immediately while the previous run is still
      // unwinding its .part and write stream. Starting now would share the staging
      // file between two executions — queue the retry for when the unwind ends.
      job.pendingRetry = true;
      return { ok: true, deferred: true };
    }
    if (job.status === 'done') return { ok: false, error: 'Already downloaded' };
    // A finished file for this job is replaced; the .part staging file and the
    // segmented resume state are PRESERVED on purpose — that is what lets a retry
    // continue where a failed download stopped instead of starting over.
    if (job.filePath && fs.existsSync(job.filePath)) {
      try { fs.unlinkSync(job.filePath); } catch { /* ignore */ }
    }
    // Byte truth lives in the segmented resume plan when one exists — a pre-sized
    // .part is full-length on disk even when most segments are still zeros.
    let partBytes = 0;
    const segPlan = job.resume && Array.isArray(job.resume.segments) ? job.resume.segments : null;
    if (segPlan) {
      partBytes = segPlan.reduce((n, s) => {
        const len = Math.max(0, (s.end || 0) - (s.start || 0) + 1);
        return n + (s.done ? len : Math.min(Math.max(0, s.received || 0), len));
      }, 0);
    } else {
      try { partBytes = fs.statSync(`${job.filePath}.part`).size; } catch { partBytes = 0; }
    }
    job.cancelled = false;
    job.controller = null;
    job.status = 'queued';
    job.error = null;
    job.receivedBytes = partBytes;
    job.progress = job.totalBytes && partBytes ? Math.min(0.99, partBytes / job.totalBytes) : 0;
    job.speedBps = 0;
    job.autoRetries = 0;
    delete job.nextRetryAt;
    // Preserve validator + total size so _run() can safely resume the .part file.
    job.pathToken = this._claimPath(job.filePath);
    this._emit(job);
    this._pump();
    return { ok: true };
  }

  async _pump() {
    if (this.active >= MAX_CONCURRENT) return;
    const now = Date.now();
    const next = [...this.jobs.values()].find((j) => j.status === 'queued' && !(j.nextRetryAt && j.nextRetryAt > now));
    if (!next) return;
    this.active += 1;
    next.status = 'downloading';
    next.inFlight = true;
    this._emit(next);
    try {
      await this._run(next);
    } catch (err) {
      if (next.cancelled) {
        next.status = 'cancelled';
        next.error = null;
      } else if (next.powerInterrupted) {
        next.status = 'interrupted';
        next.error = 'Download paused (sleep or shutdown) — it will resume on its own';
        next.powerInterrupted = false;
      } else if (isTransientDownloadError(err) && (next.autoRetries || 0) < this.autoRetryDelays.length) {
        next.autoRetries = (next.autoRetries || 0) + 1;
        const delay = this.autoRetryDelays[next.autoRetries - 1] || 6000;
        next.status = 'queued';
        next.error = `Retrying after a network error (attempt ${next.autoRetries + 1} of ${this.autoRetryDelays.length + 1})…`;
        next.nextRetryAt = Date.now() + delay;
        this._emit(next);
        const timer = setTimeout(() => {
          if (!next.nextRetryAt) return;
          delete next.nextRetryAt;
          if (next.status === 'queued') this._pump();
        }, delay);
        if (timer.unref) timer.unref();
      } else {
        next.status = 'error';
        next.error = String(err && err.message ? err.message : err);
      }
      this._emit(next);
      this._save({ flush: true });
    } finally {
      this.active -= 1;
      next.inFlight = false;
      if (next.pendingRetry && this.jobs.has(next.id)) {
        next.pendingRetry = false;
        this.retry(next.id); // the unwind is over — safe to start the retry now
      } else if (next.pendingRetry) {
        next.pendingRetry = false;
      }
      this._pump();
    }
  }

  /** Abort live requests before OS suspend; their .part files remain resumable. */
  interruptActive() {
    for (const job of this.jobs.values()) {
      if (job.status !== 'downloading' || !job.controller) continue;
      job.powerInterrupted = true;
      try { job.controller.abort(new Error('Computer is suspending')); } catch { /* best effort */ }
    }
    this._save({ flush: true });
  }

  /** Requeue jobs interrupted by sleep once networking has had a moment to return. */
  resumeInterrupted() {
    for (const job of this.jobs.values()) {
      if (job.status !== 'interrupted') continue;
      job.status = 'queued';
      job.error = null;
      this._emit(job);
    }
    this._pump();
  }

  /** Fetch the playlist head and estimate total duration (VOD m3u8 EXTINF sum, or
   *  MPD mediaPresentationDuration). Used only for the progress bar; never throws. */
  async _sniffStreamDuration(job) {
    const url = String(job.url || '');
    if (!/^https?:\/\//i.test(url)) return null;
    const headers = {};
    for (const [k, v] of Object.entries(job.headers || {})) headers[k] = String(v);
    if (!Object.keys(headers).some((k) => /^user-agent$/i.test(k))) {
      headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('playlist sniff timed out')), 10000);
    if (timer.unref) timer.unref();
    try {
      const res = await fetch(url, { headers, redirect: 'follow', signal: controller.signal });
      if (!res.ok || !res.body) return null;
      const reader = res.body.getReader();
      const chunks = [];
      let read = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        read += value.byteLength;
        if (read > PLAYLIST_SNIFF_BYTES) { try { await reader.cancel(); } catch { /* ignore */ } return null; } // direct file, not a playlist
        chunks.push(Buffer.from(value));
      }
      const text = Buffer.concat(chunks).toString('utf8');
      const direct = parseM3u8Duration(text) ?? parseMpdDuration(text);
      if (direct) return direct;
      // Master playlist: it carries no EXTINF — fetch the first variant once instead.
      const variant = /#EXT-X-STREAM-INF[^\n]*\n([^#\s][^\n]*)/.exec(text);
      if (variant) {
        try {
          const child = new URL(variant[1].trim(), url).toString();
          if (/^https?:\/\//i.test(child)) {
            const res2 = await fetch(child, { headers, redirect: 'follow', signal: controller.signal });
            if (res2.ok) {
              const t2 = await res2.text();
              if (t2.length <= PLAYLIST_SNIFF_BYTES) return parseM3u8Duration(t2);
            }
          }
        } catch { /* fall through to unknown duration */ }
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Remux an HLS/DASH link to MP4 via the bundled ffmpeg (`-c copy`). No Range
   *  resume exists at the remux layer, so failures start from scratch and the
   *  partial file is removed — unlike the byte-download path above. */
  async _runRemux(job) {
    const ffmpeg = this.getFfmpegPath ? this.getFfmpegPath() : null;
    if (!ffmpeg) throw new Error('HLS/DASH downloads need the bundled ffmpeg, which is not available in this build.');
    const partPath = `${job.filePath}.part`;
    // Best-effort duration sniff so the bar can show a real percentage for HLS/DASH.
    // ffmpeg starts NOW — the sniff fills job.durationSec in a few hundred ms and the
    // progress handler picks it up for subsequent out_time_us records. Never fatal.
    if (!(Number(job.durationSec) > 0)) {
      this._sniffStreamDuration(job).then((d) => {
        if (d && !(Number(job.durationSec) > 0)) job.durationSec = d;
      }).catch(() => { /* duration stays unknown — byte counter still works */ });
    }
    this._unlinkPartIfOwned(job, partPath)
    const controller = new AbortController();
    job.controller = controller;
    const timer = setTimeout(() => controller.abort(new Error('Download timed out')), 6 * 60 * 60 * 1000);
    if (timer.unref) timer.unref();
    const args = buildRemuxArgs({ url: job.url, headers: job.headers || {}, outPath: partPath });
    let child = null;
    try {
      child = this.spawnImpl(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      clearTimeout(timer);
      job.controller = null;
      throw new Error(`Could not start ffmpeg: ${(err && err.message) || err}`);
    }
    job.child = child;
    controller.signal.addEventListener('abort', () => { try { child.kill('SIGKILL'); } catch { /* already dead */ } }, { once: true });
    // stdout carries `-progress pipe:1` records; parse out_time_us for a
    // duration-relative progress bar. stderr carries the banner (with the
    // Duration line for VOD playlists) and any failure detail.
    let stdoutTail = '';
    let stderrTail = '';
    // May be filled from the playlist sniff, or from ffmpeg's stderr Duration line.
    let remuxDurationSec = Number(job.durationSec) > 0 ? Number(job.durationSec) : null;
    let lastStatAt = 0;
    let lastGrowthAt = Date.now();
    let lastBytes = 0;
    let stallReason = null;
    // Byte counter ticks even when ffmpeg prints no out_time_us (HLS playlists without
    // timestamps) — the user gets a live "1.2 GB" instead of a frozen "0 B".
    const statTimer = setInterval(() => {
      statPart();
      if (job.receivedBytes > lastBytes) { lastBytes = job.receivedBytes; lastGrowthAt = Date.now(); }
      else if (Date.now() - lastGrowthAt > STALL_KILL_MS) {
        stallReason = `the stream stopped sending data (${fmtMb(job.receivedBytes)} received)`;
        try { controller.abort(new Error(stallReason)); } catch { /* already dead */ }
      }
      this._emit(job);
    }, 1000);
    if (statTimer.unref) statTimer.unref();
    const statPart = () => {
      try { job.receivedBytes = fs.statSync(partPath).size; } catch { /* not yet created */ }
    };
    child.stdout.on('data', (d) => {
      stdoutTail += d;
      if (stdoutTail.length > 64 * 1024) stdoutTail = stdoutTail.slice(-8192);
      for (;;) {
        const nl = stdoutTail.indexOf('\n');
        if (nl < 0) break;
        const line = stdoutTail.slice(0, nl).trim();
        stdoutTail = stdoutTail.slice(nl + 1);
        const m = /^out_time_us=(\d+)$/.exec(line);
        if (!remuxDurationSec && Number(job.durationSec) > 0) remuxDurationSec = Number(job.durationSec); // sniff landed after spawn
        if (m) {
          const outSec = Number(m[1]) / 1e6;
          if (Number.isFinite(outSec) && remuxDurationSec) job.progress = Math.max(job.progress || 0, Math.min(0.99, outSec / remuxDurationSec));
          lastGrowthAt = Date.now(); // ffmpeg is making progress — not stalled
          const now = Date.now();
          if (now - lastStatAt > 800) { lastStatAt = now; statPart(); this._emit(job); }
        }
      }
    });
    child.stderr.on('data', (d) => {
      stderrTail = (stderrTail + d).slice(-6000);
      if (remuxDurationSec == null) {
        const found = parseFfmpegDuration(stderrTail);
        if (found) remuxDurationSec = found;
      }
    });
    const code = await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', (c, signal) => resolve(signal ? -1 : c));
    }).finally(() => { clearTimeout(timer); clearInterval(statTimer); statPart(); this._emit(job); job.controller = null; job.child = null; });
    if (controller.signal.aborted || job.cancelled) {
      this._unlinkPartIfOwned(job, partPath)
      job.receivedBytes = 0;
      if (stallReason) throw new Error(stallReason);
      throw new Error('cancelled');
    }
    if (code !== 0) {
      this._unlinkPartIfOwned(job, partPath)
      const tail = stderrTail.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-1)[0];
      // ffmpeg says e.g. "Connection to ... failed" on network resets — leave the message
      // intact so the transient-retry classifier sees the network wording.
      throw new Error(`ffmpeg remux failed${tail ? `: ${tail}` : ` (exit ${code})`}`);
    }
    const actual = fs.statSync(partPath).size;
    fs.renameSync(partPath, job.filePath);
    job.receivedBytes = actual;
    job.totalBytes = actual;
    job.progress = 1;
    job.status = 'done';
    job.error = null;
    statPart();
    this._emit(job);
    this._save({ flush: true });
  }

  /**
   * IDM-class multi-connection attempt on the shared .part staging file.
   * Returns true when the job was driven to completion on this path; false when
   * the origin cannot be segmented (no Range support / unknown size / too small),
   * so the caller falls back to the single-stream path. Throws transfer failures —
   * they flow into the same transient-failure classifier as single-stream errors,
   * and the .part file + segmented resume state are preserved for the next attempt.
   */
  async _runSegmented(job) {
    const partPath = `${job.filePath}.part`;
    const headers = Object.assign({}, job.headers || {});
    const controller = new AbortController();
    job.controller = controller;
    const timer = setTimeout(() => controller.abort(new Error('Download timed out')), 6 * 60 * 60 * 1000);
    if (timer.unref) timer.unref();
    let speedEma = 0;
    let lastTick = Date.now();
    let bytesSince = 0;
    try {
      fs.mkdirSync(path.dirname(job.filePath), { recursive: true });
      const outcome = await runSegmented(job, {
        partPath,
        headers,
        signal: controller.signal,
        fetchImpl: fetch,
        onBytes: (n) => {
          bytesSince += n;
          const now = Date.now();
          if (now - lastTick >= 1000) {
            const inst = bytesSince / ((now - lastTick) / 1000);
            speedEma = speedEma ? speedEma * 0.7 + inst * 0.3 : inst;
            job.speedBps = Math.round(speedEma);
            bytesSince = 0;
            lastTick = now;
            this._emit(job);
          }
        },
      });
      clearTimeout(timer);
      if (outcome !== 'done') {
        job.speedBps = 0;
        job.controller = null;
        return false; // origin cannot be segmented — caller falls back single-stream
      }
      const actual = fs.statSync(partPath).size;
      if (job.totalBytes && actual !== job.totalBytes) {
        throw new Error(`Incomplete download (${actual}/${job.totalBytes} bytes)`);
      }
      fs.renameSync(partPath, job.filePath);
      job.receivedBytes = actual;
      job.totalBytes = actual;
      job.progress = 1;
      job.speedBps = 0;
      job.status = 'done';
      job.error = null;
      job.resume = null;
      job.controller = null;
      this._emit(job);
      this._save({ flush: true });
      return true;
    } catch (err) {
      clearTimeout(timer);
      job.speedBps = 0;
      job.controller = null;
      if (job.cancelled) {
        this._unlinkPartIfOwned(job, partPath)
        job.resume = null;
        job.receivedBytes = 0;
      }
      throw err; // classified by _pump exactly like single-stream failures
    } finally {
      if (job.controller === controller) job.controller = null;
    }
  }

  async _run(job) {
    if (job.ffmpeg) return this._runRemux(job);
    const h = {};
    for (const [k, v] of Object.entries(job.headers || {})) h[k] = v;
    if (job.proxyBase && /\.m3u8(\?|$)/i.test(job.url)) {
      throw new Error('HLS playlists cannot be downloaded directly — open them in the in-app player instead.');
    }
    if (await this._runSegmented(job)) return;
    const controller = new AbortController();
    job.controller = controller;
    const timer = setTimeout(() => controller.abort(new Error('Download timed out')), 6 * 60 * 60 * 1000);
    if (timer.unref) timer.unref();
    const partPath = `${job.filePath}.part`;
    let file = null;
    try {
      fs.mkdirSync(path.dirname(job.filePath), { recursive: true });
      let existing = 0;
      try { existing = fs.statSync(partPath).size; } catch { existing = 0; }
      if (job.totalBytes && existing >= job.totalBytes && existing > 0) {
        // A full-length staging file is either every byte here (crash before rename) or a
        // segmented pre-size with holes — indistinguishable from outside. Correctness
        // wins: drop it and download fresh rather than adopt ambiguous bytes.
        this._unlinkPartIfOwned(job, partPath)
        existing = 0;
      }
      const validator = job.etag || job.lastModified || null;
      // Resume is attempted only when partial bytes exist AND the job pins a validator.
      // A 206 + matching offset and total is never enough to splice: bytes are appended
      // ONLY when responseMatchesJob() verifies the origin re-presented a validator from
      // the same representation we hold (etag, weak-tolerant; or Last-Modified). A job
      // with no validator at all has nothing to check a resume against — don't even ask;
      // outcomes identical to a rejected attempt, minus the wasted request.
      const canResume = existing > 0 && !!validator;
      const headers = Object.assign({ 'User-Agent': 'Mozilla/5.0', 'Accept-Encoding': 'identity' }, h);
      // undici decompresses gzip transparently but keeps the original Content-Length;
      // with identity we get exact bytes (and range accounting stays truthful).
      if (canResume) {
        headers.Range = `bytes=${existing}-`;
        if (validator) headers['If-Range'] = validator;
      }
      let res = await fetch(job.url, { headers, redirect: 'follow', signal: controller.signal });
      if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
      let append = false;
      if (canResume && res.status === 206) {
        const range = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(res.headers.get('content-range') || '');
        const startOk = range && Number(range[1]) === existing;
        const totalFromRange = range && range[3] !== '*' ? Number(range[3]) : null;
        const totalOk = !totalFromRange || !job.totalBytes || totalFromRange === job.totalBytes;
        const identityOk = responseMatchesJob(job, res);
        if (startOk && totalOk && identityOk) {
          // Identity verified by a matching validator — append is safe.
          append = true;
        } else {
          // Representation changed or identity cannot be verified — never splice
          // mismatched bytes into the .part file. Restart this attempt cleanly.
          await res.body?.cancel().catch(() => {});
          this._unlinkPartIfOwned(job, partPath)
          existing = 0;
          const fresh = await fetch(job.url, {
            headers: Object.assign({ 'User-Agent': 'Mozilla/5.0', 'Accept-Encoding': 'identity' }, h),
            redirect: 'follow',
            signal: controller.signal,
          });
          if (!fresh.ok) throw new Error(`HTTP ${fresh.status}`);
          res = fresh;
        }
      } else if (res.status === 200) {
        // Server ignored Range or representation changed: restart cleanly, never append.
        existing = 0;
        append = false;
      } else {
        throw new Error(`Unexpected HTTP ${res.status}`);
      }
      job.etag = res.headers.get('etag') || job.etag || null;
      job.lastModified = res.headers.get('last-modified') || job.lastModified || null;
      const contentLength = Number(res.headers.get('content-length') || 0) || null;
      const contentRange = /^bytes\s+\d+-(\d+)\/(\d+|\*)$/i.exec(res.headers.get('content-range') || '');
      job.totalBytes = contentRange && contentRange[2] !== '*' ? Number(contentRange[2]) : (contentLength ? existing + contentLength : job.totalBytes);
      file = fs.createWriteStream(partPath, { flags: append ? 'a' : 'w' });
      let streamError = null;
      file.on('error', (err) => { streamError = err; try { controller.abort(err); } catch { /* best effort */ } });
      const reader = res.body.getReader();
      let received = existing;
      job.fileRef = file;
      job.receivedBytes = existing;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (streamError) throw streamError;
        if (job.cancelled) throw new Error('cancelled');
        const chunk = Buffer.from(value);
        if (!file.write(chunk)) {
          await new Promise((resolve, reject) => {
            file.once('drain', resolve);
            file.once('error', reject);
          });
        }
        if (streamError) throw streamError;
        received += value.byteLength;
        job.receivedBytes = received;
        job.progress = job.totalBytes ? received / job.totalBytes : 0;
        if (received % (512 * 1024) < value.byteLength) this._emit(job);
      }
      await new Promise((resolve, reject) => {
        file.once('finish', resolve);
        file.once('error', reject);
        file.end();
      });
      file = null;
      // Validate known length before promoting the partial file.
      const actual = fs.statSync(partPath).size;
      if (job.totalBytes && actual !== job.totalBytes) throw new Error(`Incomplete download (${actual}/${job.totalBytes} bytes)`);
      fs.renameSync(partPath, job.filePath);
      job.receivedBytes = actual;
      job.status = 'done';
      job.progress = 1;
      job.error = null;
      this._emit(job);
      this._save({ flush: true });
    } catch (err) {
      await closeWriteStream(file);
      try { job.receivedBytes = fs.statSync(partPath).size; } catch { /* no partial file */ }
      if (job.cancelled) {
        this._unlinkPartIfOwned(job, partPath)
        job.receivedBytes = 0;
      }
      // Keep .part on network/power errors for a validator-safe retry.
      throw err;
    } finally {
      clearTimeout(timer);
      job.controller = null;
      job.fileRef = null;
      this._save({ flush: true });
    }
  }
}

module.exports = { DownloadManager, sanitizeFileName, MAX_PERSISTED_JOBS, INTERRUPT_ERROR, parseM3u8Duration, parseMpdDuration };