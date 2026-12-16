'use strict';
/**
 * Cinelab — download manager.
 * Direct media files (mp4/mkv/webm/mp3/…) are downloaded through the media proxy
 * (so hosts that require Referer headers still work) straight to disk with progress.
 * HLS playlists are not remuxed; they are marked 'hls' and can be played in-app instead.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { once } = require('events');

const MAX_CONCURRENT = 2;
const DISPLAY_NAME_MAX = 120;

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
   */
  constructor({ getDownloadDir, onUpdate, stateFile = null, autoRetryDelays = AUTO_RETRY_DELAYS_MS }) {
    this.getDownloadDir = getDownloadDir;
    this.onUpdate = onUpdate || (() => {});
    this.stateFile = stateFile;
    this.autoRetryDelays = Array.isArray(autoRetryDelays) && autoRetryDelays.length ? autoRetryDelays : AUTO_RETRY_DELAYS_MS;
    this.jobs = new Map(); // id -> job
    this.reservedPaths = new Set(); // paths claimed by live/restored jobs — collision-free enqueue
    this.active = 0;
    this._saveTimer = null;
    this._restore();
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
      };
      this.jobs.set(job.id, job);
      this.reservedPaths.add(path.resolve(job.filePath));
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
          .map(({ controller, fileRef, cancelled, powerInterrupted, ...rest }) => rest)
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

  /** Synchronous flush for app shutdown. */
  flush() {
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
      .map(({ controller, fileRef, cancelled, powerInterrupted, ...job }) => job);
  }

  enqueue({ name, url, headers, referer, proxyBase }) {
    const id = crypto.randomUUID();
    const dir = this.getDownloadDir();
    fs.mkdirSync(dir, { recursive: true });
    const safe = sanitizeFileName(name);
    const ext = extensionFromUrl(url);
    let filePath = path.join(dir, safe + ext);
    if (fs.existsSync(filePath) || this.reservedPaths.has(path.resolve(filePath))) {
      filePath = path.join(dir, `${safe}-${id.slice(0, 8)}${ext}`);
    }
    this.reservedPaths.add(path.resolve(filePath));
    const job = {
      id, name: safe, url, headers: headers || (referer ? { Referer: referer } : {}),
      proxyBase, filePath, progress: 0, receivedBytes: 0, etag: null, lastModified: null, totalBytes: null,
      status: 'queued', error: null, createdAt: Date.now(),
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
    if (job.status === 'downloading') return this.cancel(id);
    this.jobs.delete(id);
    this.reservedPaths.delete(path.resolve(job.filePath));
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
    if (job.status === 'done') return { ok: false, error: 'Already downloaded' };
    // Drop the partial file — the retry starts clean instead of appending.
    if (job.filePath && fs.existsSync(job.filePath)) {
      try { fs.unlinkSync(job.filePath); } catch { /* ignore */ }
    }
    job.cancelled = false;
    job.controller = null;
    job.status = 'queued';
    job.error = null;
    job.progress = 0;
    job.receivedBytes = 0;
    job.autoRetries = 0;
    delete job.nextRetryAt;
    // Preserve validator + total size so _run() can safely resume the .part file.
    this.reservedPaths.add(path.resolve(job.filePath));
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
    this._emit(next);
    try {
      await this._run(next);
    } catch (err) {
      if (next.cancelled) {
        next.status = 'cancelled';
        next.error = null;
      } else if (next.powerInterrupted) {
        next.status = 'interrupted';
        next.error = 'Download paused while the computer was sleeping';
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

  async _run(job) {
    const h = {};
    for (const [k, v] of Object.entries(job.headers || {})) h[k] = v;
    if (job.proxyBase && /\.m3u8(\?|$)/i.test(job.url)) {
      throw new Error('HLS playlists cannot be downloaded directly — open them in the in-app player instead.');
    }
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
      // Never append to an unvalidated partial representation. A validator is required
      // to protect against a media URL serving a different file after sleep.
      const canResume = existing > 0 && (job.etag || job.lastModified);
      if (existing > 0 && !canResume) {
        fs.unlinkSync(partPath);
        existing = 0;
      }
      const headers = Object.assign({ 'User-Agent': 'Mozilla/5.0' }, h);
      if (canResume) {
        headers.Range = `bytes=${existing}-`;
        headers['If-Range'] = job.etag || job.lastModified;
      }
      let res = await fetch(job.url, { headers, redirect: 'follow', signal: controller.signal });
      if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);
      let append = false;
      if (canResume && res.status === 206) {
        const range = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(res.headers.get('content-range') || '');
        const responseValidator = res.headers.get('etag') || res.headers.get('last-modified');
        if (!range || Number(range[1]) !== existing || (responseValidator && responseValidator !== (job.etag || job.lastModified))) {
          await res.body?.cancel().catch(() => {});
          // The partial file can never become valid again from this state — drop it so
          // the next retry actually starts over, as the error message tells the user.
          try { fs.unlinkSync(partPath); } catch { /* ignore */ }
          throw new Error('Server returned an invalid range response; retry the download to start again.');
        }
        append = true;
      } else if (res.status === 200) {
        // Server ignored Range or representation changed: restart cleanly, never append.
        existing = 0;
        append = false;
      } else if (res.status !== 206) {
        throw new Error(`Unexpected HTTP ${res.status} while resuming`);
      } else if (!canResume) {
        throw new Error('Server returned partial content without a valid resume request');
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
        try { fs.unlinkSync(partPath); } catch { /* ignore */ }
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

module.exports = { DownloadManager, sanitizeFileName, MAX_PERSISTED_JOBS, INTERRUPT_ERROR };