'use strict';
/**
 * Multi-connection segmented HTTP download — the "IDM algorithm".
 *
 * Splits a direct-media file into independent Range segments fetched in
 * parallel (one connection each), writes them at fixed offsets into the same
 * `<file>.part` staging file the single-stream path uses, and persists a
 * per-segment resume state so a retry after failure continues from the exact
 * bytes already on disk instead of starting over.
 *
 * Falls back to null for anything not worth splitting:
 *   - the origin does not honor Range requests (or answers 200 to one),
 *   - the total size is unknown (chunked/live origins),
 *   - the file is too small to benefit,
 *   - the origin rejects the probe outright.
 * The caller then uses the plain single-stream path — same staging file, same
 * guarantees. Either way the file never appears at `filePath` until every
 * byte is accounted for.
 *
 * Why not shell out to aria2/Free Download Manager instead: those ship
 * platform-specific binaries (packaging + signing risk on Windows/macOS/Linux)
 * and a second supervision surface inside the app. The registry here already
 * persists job state, the proxy/fetch stack already handles redirects and
 * headers, and the segmented core above is ~300 lines of testable Node.
 */
const fs = require('fs');
const path = require('path');

const MIN_SEGMENTED_BYTES = 8 * 1024 * 1024;   // < 8 MB: not worth the overhead
const MAX_CONNECTIONS = 8;                       // per file — matches the usual IDM default
const SEGMENT_RETRIES = 3;
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const { etagsMatch, lastModifiedMatches } = require('./validators');

function defaultHeaders(headers) {
  const h = Object.assign({ 'User-Agent': USER_AGENT, 'Accept-Encoding': 'identity' }, headers || {});
  // Drop any stale Range/If-Range from caller headers — segments set their own.
  for (const k of Object.keys(h)) {
    if (/^range$|^if-range$/i.test(k)) delete h[k];
  }
  return h;
}

/** Ask the origin for a single byte. 206 + Content-Range → range-capable server.
 *  ANY probe failure (network down, blocked, weird status) reports ok:false so the
 *  caller silently falls back to the single-stream path — never fatal by itself. */
async function probeRange(url, headers, fetchImpl, signal) {
  let res;
  try {
    res = await fetchImpl(url, {
      headers: Object.assign(defaultHeaders(headers), { Range: 'bytes=0-0' }),
      redirect: 'follow',
      signal,
    });
  } catch {
    return { ok: false, total: null, etag: null, lastModified: null };
  }
  if (res.status === 206) {
    const m = /^bytes\s+0-0\/(\d+|\*)$/i.exec(res.headers.get('content-range') || '');
    const total = m && m[1] !== '*' ? Number(m[1]) : null;
    try { await res.body?.cancel(); } catch { /* ignore */ }
    return {
      ok: true,
      total: Number.isFinite(total) ? total : null,
      etag: res.headers.get('etag') || null,
      lastModified: res.headers.get('last-modified') || null,
    };
  }
  if (res.status === 200) {
    // Server ignores Range: read nothing, let the caller single-stream it.
    try { await res.body?.cancel(); } catch { /* ignore */ }
    const len = Number(res.headers.get('content-length') || 0) || null;
    return { ok: false, total: len, etag: res.headers.get('etag') || null, lastModified: res.headers.get('last-modified') || null };
  }
  try { await res.body?.cancel(); } catch { /* ignore */ }
  return { ok: false, total: null, etag: null, lastModified: null };
}

/** Plan segments: [start, end] inclusive. Sizes are ~uniform — MAX_CONNECTIONS
 *  for every file worth splitting, the way IDM defaults to 8 connections. */
function planSegments(total, connections = MAX_CONNECTIONS) {
  const count = Math.max(1, Math.min(connections, Math.floor(total / 65536) || 1));
  const per = Math.ceil(total / count);
  const segments = [];
  for (let i = 0; i < count; i++) {
    const start = i * per;
    const end = Math.min(total - 1, start + per - 1);
    if (start > total - 1) break;
    segments.push({ start, end, received: 0, done: false });
  }
  return segments;
}

/** Rehydrate a saved plan against a fresh probe (validators may have changed). */
function resumePlan(saved, probe) {
  if (!saved || saved.version !== 1) return null;
  if (!Number.isFinite(saved.totalBytes) || saved.totalBytes !== probe.total) return null;
  const savedEtag = saved.etag || null;
  const probeEtag = probe.etag || null;
  const savedLastModified = saved.lastModified || null;
  const probeLastModified = probe.lastModified || null;
  // A disagreement between two declared validators is proof of a different
  // representation — start over rather than splicing bytes.
  if (savedEtag && probeEtag && !etagsMatch(savedEtag, probeEtag)) return null;
  if (savedLastModified && probeLastModified && !lastModifiedMatches(savedLastModified, probeLastModified)) return null;
  // Staged bytes may only be adopted when identity is verifiable from at least
  // one matching validator. Same size + same offsets is never proof: a same-size
  // replacement at the same URL would splice. No validator on either side ⇒
  // start over.
  const verified = (savedEtag && probeEtag && etagsMatch(savedEtag, probeEtag))
    || (savedLastModified && probeLastModified && lastModifiedMatches(savedLastModified, probeLastModified));
  if (!verified) return null;
  const segments = Array.isArray(saved.segments) ? saved.segments : [];
  if (!segments.length) return null;
  const sane = segments.every((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.start >= 0 && s.end >= s.start && s.end < probe.total && Number.isFinite(s.received) && s.received >= 0 && s.received <= (s.end - s.start + 1));
  if (!sane) return null;
  return {
    ...saved,
    etag: probeEtag || savedEtag || null,
    lastModified: probe.lastModified || saved.lastModified || null,
    segments: segments.map((s) => ({ start: s.start, end: s.end, received: Math.min(s.received, s.end - s.start + 1), done: s.received >= s.end - s.start + 1 })),
  };
}

/**
 * Run the segmented download to completion.
 *
 * @returns {Promise<'done'|'fallback'>} 'done' when the job completed on this path;
 *   'fallback' when the origin can't do ranges / size unknown (caller falls back).
 * @throws on network/segment failure — the .part file and resume state are kept.
 */
async function runSegmented(job, { partPath, headers, signal, fetchImpl = fetch, onBytes } = {}) {
  const probe = await probeRange(job.url, headers, fetchImpl, signal);
  const total = probe.total;
  if (!probe.ok || !(total > 0) || total < MIN_SEGMENTED_BYTES) return 'fallback';

  let plan;
  const saved = job.resume;
  if (saved) {
    plan = resumePlan(saved, probe);
    if (!plan) {
      // Stale/mismatched resume state — drop the staging file and start fresh.
      try { fs.unlinkSync(partPath); } catch { /* ignore */ }
      plan = null;
    }
  }
  if (!plan) {
    plan = { version: 1, etag: probe.etag, lastModified: probe.lastModified, totalBytes: total, segments: planSegments(total) };
  }
  job.resume = plan;
  job.etag = plan.etag;
  job.lastModified = plan.lastModified;
  job.totalBytes = total;

  fs.mkdirSync(path.dirname(partPath), { recursive: true });
  // Pre-size the staging file so every segment can pwrite at its offset.
  // 'r+' never truncates; a fresh file is created with 'w+'. truncate(total)
  // extends a short/absent file with zeros and trims an oversized one.
  const partExists = fs.existsSync(partPath);
  const handle = await fs.promises.open(partPath, partExists ? 'r+' : 'w+');
  await handle.truncate(total);

  const perSegmentReceived = () => plan.segments.reduce((n, s) => n + Math.min(s.received, s.end - s.start + 1), 0);
  job.receivedBytes = perSegmentReceived();
  job.progress = job.receivedBytes / total;

  const workers = plan.segments.filter((s) => !s.done).map((segment) => downloadSegment(segment, {
    url: job.url,
    headers,
    signal,
    fetchImpl,
    handle,
    job,
    onBytes,
  }));

  // Wait for EVERY worker before closing the shared handle — otherwise a fast
  // segment's tail bytes pwrite into a closed fd and corrupt the accounting.
  const results = await Promise.allSettled(workers);
  await handle.close().catch(() => {});
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) {
    job.receivedBytes = perSegmentReceived();
    job.progress = job.receivedBytes / total;
    throw failed.reason;
  }
  job.receivedBytes = total;
  job.progress = 1;
  return 'done';
}

async function downloadSegment(segment, { url, headers, signal, fetchImpl, handle, job, onBytes }) {
  let attempt = 0;
  let lastErr = null;
  for (;;) {
    attempt += 1;
    try {
      // Resume from whatever the last attempt managed to write.
      let pos = segment.start + segment.received;
      if (pos > segment.end) { segment.done = true; return; }
      const res = await fetchImpl(url, {
        headers: Object.assign(defaultHeaders(headers), { Range: `bytes=${pos}-${segment.end}` }),
        redirect: 'follow',
        signal,
      });
      if (res.status !== 206) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error(`HTTP ${res.status} on range request`);
      }
      const range = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(res.headers.get('content-range') || '');
      if (!range || Number(range[1]) !== pos) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error('Server returned an unexpected range response');
      }
      // ETag consistency: if both sides declare one, they must match.
      const resEtag = res.headers.get('etag');
      if (job.etag && resEtag && resEtag !== job.etag) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error('The file changed on the server during download — retry to start over');
      }
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (signal && signal.aborted) { try { await reader.cancel(); } catch { /* ignore */ } throw signal.reason || new Error('cancelled'); }
        const buf = Buffer.from(value);
        await handle.write(buf, 0, buf.length, pos);
        segment.received = pos + buf.length - segment.start;
        pos += buf.length;
        job.receivedBytes = (job.receivedBytes || 0) + buf.length;
        job.progress = job.totalBytes ? Math.min(0.99, job.receivedBytes / job.totalBytes) : 0;
        if (typeof onBytes === 'function') onBytes(buf.length);
      }
      if (segment.received < segment.end - segment.start + 1) {
        throw new Error(`Segment ended early (${segment.received}/${segment.end - segment.start + 1} bytes)`);
      }
      segment.done = true;
      return;
    } catch (err) {
      lastErr = err;
      if (signal && signal.aborted) throw err;
      if (attempt >= SEGMENT_RETRIES) throw lastErr;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

module.exports = {
  runSegmented,
  planSegments,
  resumePlan,
  probeRange,
  MIN_SEGMENTED_BYTES,
  MAX_CONNECTIONS,
};
