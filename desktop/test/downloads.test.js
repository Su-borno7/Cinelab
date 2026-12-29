'use strict';
/**
 * Download registry persistence + retry + partial-file cleanup.
 * fetch is stubbed; streams are real web streams.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { DownloadManager, sanitizeFileName, INTERRUPT_ERROR, parseM3u8Duration, parseMpdDuration } = require('../src/main/downloads');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-dl-'));
}

function stubFetch(handler) {
  const original = global.fetch;
  global.fetch = handler;
  return () => { global.fetch = original; };
}

/** Poll until `pred` holds or we give up — deterministic waiting for the async pump. */
// Wall-clock budget, not a fixed number of microtask ticks — Windows CI runners
// can need far more than 400 setImmediate rounds for the download chain to finish.
async function waitFor(pred, timeoutMs = 8000) {
  const start = Date.now();
  for (;;) {
    if (pred()) return;
    if (Date.now() - start >= timeoutMs) throw new Error(`waitFor timed out after ${timeoutMs}ms`);
    await new Promise((r) => setImmediate(r));
  }
}

function streamResponse(chunks, { status = 200, contentLength } = {}) {
  const stream = new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) controller.enqueue(Buffer.from(String(chunk), 'utf8'));
      controller.close();
    },
  });
  const headers = {};
  if (contentLength != null) headers['content-length'] = String(contentLength);
  return new Response(stream, { status, headers });
}

function erroringStreamResponse(chunksBeforeError) {
  const stream = new ReadableStream({
    async start(controller) {
      for (const chunk of chunksBeforeError) controller.enqueue(Buffer.from(String(chunk), 'utf8'));
      controller.error(new Error('connection reset'));
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-length': '999999' } });
}

test('sanitizeFileName strips path separators and illegal characters', () => {
  assert.equal(sanitizeFileName('a/b\\c:d*e?f"g<h>i|j'), 'a_b_c_d_e_f_g_h_i_j');
  assert.equal(sanitizeFileName('  spaced   out  '), 'spaced out');
  assert.equal(sanitizeFileName(''), 'download');
  assert.equal(sanitizeFileName(null), 'download');
});

test('a completed download lands on disk, reaches done, and is persisted', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'downloads');
  const stateFile = path.join(dir, 'downloads.json');
  const restore = stubFetch(async () => streamResponse(['hello ', 'world'], { contentLength: 11 }));
  const updates = [];
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, onUpdate: (j) => updates.push(j.status), stateFile });
    const job = dm.enqueue({ name: 'movie', url: 'https://cdn.example.com/movie.mp4' });
    await waitFor(() => job.status === 'done');
    assert.equal(job.status, 'done');
    assert.equal(fs.readFileSync(job.filePath, 'utf8'), 'hello world');
    dm.flush();
  } finally {
    restore();
  }
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].status, 'done');
  assert.equal(persisted[0].name, 'movie');
});

test('http error leaves status error and no partial file', async () => {
  const dir = tmp();
  const restore = stubFetch(async () => new Response('nope', { status: 404 }));
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd') });
    const job = dm.enqueue({ name: 'broken', url: 'https://cdn.example.com/a.mp4' });
    await waitFor(() => job.status === 'error');
    assert.equal(job.status, 'error');
    assert.equal(fs.existsSync(job.filePath), false);
  } finally {
    restore();
  }
});

test('transient HTTP 500 is retried automatically and eventually reaches error', async () => {
  const dir = tmp();
  let calls = 0;
  // The multi-connection engine probes every attempt with `Range: bytes=0-0`; count
  // only full-file fetches toward the attempt budget this test cares about.
  const restore = stubFetch(async (_url, opts = {}) => {
    if (opts.headers && opts.headers.Range === 'bytes=0-0') return new Response('nope', { status: 500 });
    calls += 1;
    return new Response('nope', { status: 500 });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd'), autoRetryDelays: [20, 40] });
    const job = dm.enqueue({ name: 'flaky', url: 'https://cdn.example.com/a.mp4' });
    await waitFor(() => job.status === 'error');
    assert.equal(job.status, 'error');
    assert.equal(job.autoRetries, 2, 'two automatic retries were consumed');
    assert.equal(calls, 3, 'initial attempt plus two retries');
    assert.equal(fs.existsSync(job.filePath), false);
  } finally {
    restore();
  }
});

test('transient mid-stream failure retries from scratch and then succeeds', async () => {
  const dir = tmp();
  let calls = 0;
  const restore = stubFetch(async (_url, opts = {}) => {
    if (opts.headers && opts.headers.Range === 'bytes=0-0') return streamResponse(['x'], { contentLength: 1 });
    calls += 1;
    return calls === 1
      ? erroringStreamResponse(['partial-bytes'])
      : streamResponse(['full ', 'payload'], { contentLength: 12 });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd'), autoRetryDelays: [20, 40] });
    const job = dm.enqueue({ name: 'recovers', url: 'https://cdn.example.com/a.mp4' });
    await waitFor(() => job.status === 'done');
    assert.equal(job.status, 'done');
    assert.equal(fs.readFileSync(job.filePath, 'utf8'), 'full payload');
    assert.equal(calls, 2);
  } finally {
    restore();
  }
});

test('mid-stream failure preserves a partial file for a safe retry', async () => {
  const dir = tmp();
  const restore = stubFetch(async () => erroringStreamResponse(['partial-bytes']));
  try {
    // Auto-retry will re-run the download twice before giving up; inject a
    // near-zero backoff so the test does not wait on the production delays.
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd'), autoRetryDelays: [10, 20] });
    const job = dm.enqueue({ name: 'partial', url: 'https://cdn.example.com/b.mp4' });
    await waitFor(() => job.status === 'error');
    assert.equal(job.status, 'error');
    assert.equal(fs.existsSync(job.filePath), false, 'unfinished data must not appear as a completed download');
    assert.equal(fs.existsSync(`${job.filePath}.part`), true, 'partial bytes are retained separately');
  } finally {
    restore();
  }
});

test('cancel during transfer: status cancelled, partial file deleted', async () => {
  const dir = tmp();
  const restore = stubFetch((url, opts = {}) => new Promise((_, reject) => {
    const onAbort = () => reject(new Error('cancelled'));
    if (opts.signal && opts.signal.aborted) return onAbort();
    opts.signal?.addEventListener('abort', onAbort);
  }));
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd') });
    const job = dm.enqueue({ name: 'cancelme', url: 'https://cdn.example.com/c.mp4' });
    await new Promise((r) => setImmediate(r));
    dm.cancel(job.id);
    await waitFor(() => job.status === 'cancelled');
    assert.equal(job.status, 'cancelled');
    assert.equal(fs.existsSync(job.filePath), false);
  } finally {
    restore();
  }
});

test('cancel flips status to cancelled synchronously (a wedged socket cannot hold the pill at downloading)', async () => {
  const dir = tmp();
  // A fetch that never settles and never rejects on abort — simulates a wedged socket.
  const restore = stubFetch(() => new Promise(() => {}));
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd') });
    const job = dm.enqueue({ name: 'wedged', url: 'https://cdn.example.com/huge.mkv' });
    await new Promise((r) => setImmediate(r));
    const res = dm.cancel(job.id);
    assert.equal(res.ok, true);
    assert.equal(dm.jobs.get(job.id).status, 'cancelled', 'status flips synchronously, not after the abort unwinds');
    assert.equal(dm.jobs.get(job.id).cancelled, true);
  } finally {
    restore();
  }
});

test('interrupted downloads survive a restart and retry cleanly', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  const restore = stubFetch((url, opts = {}) => new Promise((_, reject) => {
    opts.signal?.addEventListener('abort', () => reject(new Error('cancelled')));
  }));
  let dm;
  try {
    dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    const job = dm.enqueue({ name: 'persisted', url: 'https://cdn.example.com/p.mp4' });
    await new Promise((r) => setImmediate(r));
    dm.flush(); // simulates before-quit flush while a download was in flight
    void job;
  } finally {
    restore();
  }
  // "Relaunch": a new manager over the same registry sees the job as interrupted
  const restore2 = stubFetch(async () => streamResponse(['done-bytes'], { contentLength: 10 }));
  try {
    const dm2 = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    const restored = dm2.list();
    assert.equal(restored.length, 1);
    assert.equal(restored[0].status, 'interrupted');
    assert.equal(restored[0].error, INTERRUPT_ERROR);
    // Retry re-downloads from scratch and completes
    const res = dm2.retry(restored[0].id);
    assert.equal(res.ok, true);
    await waitFor(() => dm2.list()[0].status === 'done');
    assert.equal(dm2.list()[0].status, 'done');
    assert.equal(fs.readFileSync(dm2.list()[0].filePath, 'utf8'), 'done-bytes');
    // Retrying a finished job is refused
    assert.equal(dm2.retry(restored[0].id).ok, false);
  } finally {
    restore2();
  }
});

test('two same-name enqueues never resolve to the same path (reserved in-memory too)', async () => {
  const dir = tmp();
  const restore = stubFetch(() => new Promise(() => {})); // never settles — jobs stay queued/downloading
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd') });
    const a = dm.enqueue({ name: 'same', url: 'https://cdn.example.com/a.mp4' });
    const b = dm.enqueue({ name: 'same', url: 'https://cdn.example.com/b.mp4' });
    assert.notEqual(a.filePath, b.filePath, 'in-flight reservations must not collide');
  } finally {
    restore();
  }
});

test('corrupt registry is moved aside and the manager starts clean', () => {
  const dir = tmp();
  const stateFile = path.join(dir, 'downloads.json');
  fs.writeFileSync(stateFile, '{{{ not json');
  const dm = new DownloadManager({ getDownloadDir: () => dir, stateFile });
  assert.equal(dm.list().length, 0);
  assert.equal(fs.readdirSync(dir).filter((f) => /\.corrupt-\d+$/.test(f)).length, 1);
});

test('remove(id) drops the job from the persisted registry (after it settles)', async () => {
  const dir = tmp();
  const stateFile = path.join(dir, 'downloads.json');
  const restore = stubFetch((url, opts = {}) => new Promise((_, reject) => {
    opts.signal?.addEventListener('abort', () => reject(new Error('cancelled')));
  }));
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd'), stateFile });
    const job = dm.enqueue({ name: 'drop', url: 'https://cdn.example.com/d.mp4' });
    await new Promise((r) => setImmediate(r));
    dm.cancel(job.id);
    await waitFor(() => job.status === 'cancelled');
    assert.equal(job.status, 'cancelled');
    assert.equal(dm.remove(job.id, { deleteFile: false }).ok, true);
    dm.flush();
    const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(persisted.length, 0);
  } finally {
    restore();
  }
});


test('retry resumes a validator-matched partial file with HTTP Range', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, 'resume.mp4');
  fs.writeFileSync(`${filePath}.part`, 'hello ');
  const id = 'resume-test-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'resume', url: 'https://cdn.example.com/resume.mp4', headers: {},
    filePath, progress: 0.5, receivedBytes: 6, totalBytes: 11,
    etag: '"v1"', lastModified: null, status: 'interrupted', createdAt: Date.now(),
  }]));
  let seenRange = false;
  const restore = stubFetch(async (_url, opts = {}) => {
    seenRange = opts.headers.Range === 'bytes=6-' && opts.headers['If-Range'] === '"v1"';
    return new Response('world', { status: 206, headers: {
      'content-length': '5', 'content-range': 'bytes 6-10/11', etag: '"v1"',
    } });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status));
    assert.equal(dm.list()[0].status, 'done', `resume failed: ${dm.list()[0].error}`);
    assert.equal(seenRange, true, 'retry must send Range and If-Range');
    assert.equal(fs.readFileSync(filePath, 'utf8'), 'hello world');
    assert.equal(fs.existsSync(`${filePath}.part`), false);
  } finally { restore(); }
});

test('a validator-less job re-downloads from scratch instead of resuming (same-size replacement)', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, 'resume-noval.mp4');
  fs.writeFileSync(`${filePath}.part`, 'hello ');
  const id = 'resume-no-validator-id';
  // The job holds no etag/last-modified (origin never sent one), and the partial
  // bytes on disk may belong to a superseded file of the same total size.
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'resume-noval', url: 'https://cdn.example.com/resume-noval.mp4', headers: {},
    filePath, progress: 0.5, receivedBytes: 6, totalBytes: 11,
    etag: null, lastModified: null, status: 'interrupted', createdAt: Date.now(),
  }]));
  const original = Buffer.from('hello world');
  const replacement = Buffer.from('HELLO WORLD'); // same size, different bytes
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range || null);
    if (range) {
      return new Response(replacement.subarray(6), { status: 206, headers: {
        'content-length': '5', 'content-range': 'bytes 6-10/11', // same size, no validators anywhere
      } });
    }
    return new Response(original, { status: 200, headers: { 'content-length': '11' } });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status));
    assert.equal(dm.list()[0].status, 'done', `expected done, got: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath).equals(original), true, 'mismatched bytes must never be spliced into the .part file');
    assert.deepEqual(ranges.filter((r) => r !== 'bytes=0-0'), [null], 'a validator-less job must not even attempt a byte-range resume');
  } finally { restore(); }
});

test('resume is refused when the job pins a validator but the origin stops echoing one', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, 'resume-silent.mp4');
  fs.writeFileSync(`${filePath}.part`, 'hello ');
  const id = 'resume-silent-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'resume-silent', url: 'https://cdn.example.com/resume-silent.mp4', headers: {},
    filePath, progress: 0.5, receivedBytes: 6, totalBytes: 11,
    etag: '"v1"', lastModified: null, status: 'interrupted', createdAt: Date.now(),
  }]));
  const original = Buffer.from('hello world');
  const replacement = Buffer.from('HELLO WORLD');
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range || null);
    if (range) {
      // If-Range honored poorly: 206 with NO validator re-presented — identity unverifiable.
      return new Response(replacement.subarray(6), { status: 206, headers: {
        'content-length': '5', 'content-range': 'bytes 6-10/11',
      } });
    }
    return new Response(original, { status: 200, headers: { 'content-length': '11' } });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status));
    assert.equal(dm.list()[0].status, 'done', `expected done, got: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath).equals(original), true, 'unverifiable bytes must never be appended');
    assert.deepEqual(ranges.filter((r) => r !== 'bytes=0-0'), ['bytes=6-', null]);
  } finally { restore(); }
});

test('resume is refused when the server ignores If-Range and re-presents a different etag', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, 'resume-etag.mp4');
  fs.writeFileSync(`${filePath}.part`, 'hello ');
  const id = 'resume-etag-mismatch-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'resume-etag', url: 'https://cdn.example.com/resume-etag.mp4', headers: {},
    filePath, progress: 0.5, receivedBytes: 6, totalBytes: 11,
    etag: '"v1"', lastModified: null, status: 'interrupted', createdAt: Date.now(),
  }]));
  const replacement = Buffer.from('HELLO WORLD');
  const ranges = [];
  let sawIfRange = null;
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range || null);
    if (range) {
      sawIfRange = opts.headers['If-Range'] || null;
      return new Response(replacement.subarray(6), { status: 206, headers: {
        'content-length': '5', 'content-range': 'bytes 6-10/11', etag: '"v2"', // If-Range ignored, file changed
      } });
    }
    return new Response(replacement, { status: 200, headers: { 'content-length': '11', etag: '"v2"' } });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status));
    assert.equal(dm.list()[0].status, 'done', `expected done, got: ${dm.list()[0].error}`);
    assert.equal(sawIfRange, '"v1"', 'the resume attempt must still carry If-Range');
    assert.equal(fs.readFileSync(filePath).equals(replacement), true, 'the changed representation must be downloaded fresh');
    assert.deepEqual(ranges.filter((r) => r !== 'bytes=0-0'), ['bytes=6-', null]);
  } finally { restore(); }
});

test('resume proceeds on a Last-Modified-only match (no etag anywhere)', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, 'resume-lm.mp4');
  fs.writeFileSync(`${filePath}.part`, 'hello ');
  const id = 'resume-lastmod-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'resume-lm', url: 'https://cdn.example.com/resume-lm.mp4', headers: {},
    filePath, progress: 0.5, receivedBytes: 6, totalBytes: 11,
    etag: null, lastModified: 'Wed, 01 Jan 2025 00:00:00 GMT', status: 'interrupted', createdAt: Date.now(),
  }]));
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range || null);
    return new Response('world', { status: 206, headers: {
      'content-length': '5', 'content-range': 'bytes 6-10/11',
      'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT', // matches the job — same representation
    } });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status));
    assert.equal(dm.list()[0].status, 'done', `resume failed: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath, 'utf8'), 'hello world');
    assert.deepEqual(ranges.filter((r) => r !== 'bytes=0-0'), ['bytes=6-'], 'matching Last-Modified must be enough for a single resume fetch');
  } finally { restore(); }
});

test('resume proceeds on a weak-etag match (W/ prefix is ignored)', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, 'resume-weak.mp4');
  fs.writeFileSync(`${filePath}.part`, 'hello ');
  const id = 'resume-weak-etag-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'resume-weak', url: 'https://cdn.example.com/resume-weak.mp4', headers: {},
    filePath, progress: 0.5, receivedBytes: 6, totalBytes: 11,
    etag: '"v1"', lastModified: null, status: 'interrupted', createdAt: Date.now(),
  }]));
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range || null);
    return new Response('world', { status: 206, headers: {
      'content-length': '5', 'content-range': 'bytes 6-10/11', etag: 'W/"v1"', // same representation, weak spelling
    } });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status));
    assert.equal(dm.list()[0].status, 'done', `resume failed: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath, 'utf8'), 'hello world');
    assert.deepEqual(ranges.filter((r) => r !== 'bytes=0-0'), ['bytes=6-'], 'a weak-etag match must be accepted as the same representation');
  } finally { restore(); }
});

test('a full-length .part staging file (crash-before-rename or segmented holes) is dropped and re-downloaded', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const filePath = path.join(downloadsDir, 'ambiguous.mp4');
  // 11 bytes of garbage, exactly totalBytes — could be a completed download whose
  // rename never happened, or a segmented pre-size with holes. Must be dropped.
  fs.writeFileSync(`${filePath}.part`, 'garbage-11');
  const id = 'ambiguous-part-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'ambiguous', url: 'https://cdn.example.com/ambiguous.mp4', headers: {},
    filePath, progress: 1, receivedBytes: 11, totalBytes: 11,
    etag: null, lastModified: null, status: 'interrupted', createdAt: Date.now(),
  }]));
  const restore = stubFetch(async (_url, opts = {}) => {
    if (opts.headers && opts.headers.Range === 'bytes=0-0') {
      return new Response('x', { status: 200, headers: { 'content-length': '11' } }); // Range ignored → fallback
    }
    return streamResponse(['hello ', 'world'], { contentLength: 11 });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status));
    assert.equal(dm.list()[0].status, 'done', `expected done, got: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath, 'utf8'), 'hello world', 'garbage staging bytes were never adopted');
  } finally {
    restore();
  }
});

/* ───────────────────────── Segmented (multi-connection) path ─────────────────── */
const SEG_SIZE = 9 * 1024 * 1024;

function makePattern(size) {
  const b = Buffer.allocUnsafe(size);
  for (let i = 0; i < size; i++) b[i] = i % 251;
  return b;
}

function segmentProbeResponse(payload, etag) {
  return new Response(payload.subarray(0, 1), {
    status: 206,
    headers: {
      'content-range': `bytes 0-0/${payload.length}`,
      'content-length': '1',
      etag,
      'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
    },
  });
}

/** Probe/slice helpers with NO validators at all (validator-less origin). */
function segmentProbeNoValidator(payload) {
  return new Response(payload.subarray(0, 1), {
    status: 206,
    headers: {
      'content-range': `bytes 0-0/${payload.length}`,
      'content-length': '1',
    },
  });
}

function segmentSliceNoValidator(payload, range) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(range || '');
  if (!m) return new Response('bad range', { status: 400 });
  const start = Number(m[1]);
  const end = Math.min(m[2] === '' ? payload.length - 1 : Number(m[2]), payload.length - 1);
  const slice = payload.subarray(start, end + 1);
  return new Response(slice, {
    status: 206,
    headers: {
      'content-range': `bytes ${start}-${end}/${payload.length}`,
      'content-length': String(slice.length),
    },
  });
}

function segmentSliceResponse(payload, range, etag) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(range || '');
  if (!m) return new Response('bad range', { status: 400 });
  const start = Number(m[1]);
  const end = Math.min(m[2] === '' ? payload.length - 1 : Number(m[2]), payload.length - 1);
  const slice = payload.subarray(start, end + 1);
  return new Response(slice, {
    status: 206,
    headers: {
      'content-range': `bytes ${start}-${end}/${payload.length}`,
      'content-length': String(slice.length),
      etag,
    },
  });
}

/** Content-Length of a `bytes=x-y` request, or 1 for the probe. */
function rangeLength(range, total) {
  if (range === 'bytes=0-0') return 1;
  const m = /^bytes=(\d+)-(\d*)$/.exec(range || '');
  if (!m) return 0;
  const start = Number(m[1]);
  const end = Math.min(m[2] === '' ? total - 1 : Number(m[2]), total - 1);
  return end - start + 1;
}

test('segmented download splits a large range-capable file across connections and assembles it', async () => {
  const dir = tmp();
  const payload = makePattern(SEG_SIZE);
  const calls = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    calls.push(range);
    if (range === 'bytes=0-0') return segmentProbeResponse(payload, '"big-v1"');
    return segmentSliceResponse(payload, range, '"big-v1"');
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd') });
    const job = dm.enqueue({ name: 'big', url: 'https://cdn.example.com/big.bin' });
    await waitFor(() => job.status === 'done', 15000);
    assert.equal(fs.readFileSync(job.filePath).equals(payload), true, 'assembled file matches the origin bytes');
    const segmentCalls = calls.filter((r) => r !== 'bytes=0-0');
    assert.ok(segmentCalls.length >= 8, `expected at least 8 segment requests, got ${segmentCalls.length}`);
  } finally {
    restore();
  }
});

test('segmented retry after a segment failure resumes completed segments instead of restarting', async () => {
  const dir = tmp();
  const payload = makePattern(SEG_SIZE);
  const per = Math.ceil(SEG_SIZE / 8);
  let failBudget = 3; // all attempts for the first segment in run 1
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range);
    if (range === 'bytes=0-0') return segmentProbeResponse(payload, '"big-v1"');
    const m = /^bytes=(\d+)-(\d*)$/.exec(range || '');
    const start = m ? Number(m[1]) : -1;
    if (failBudget > 0 && start === 0) {
      failBudget -= 1;
      const stream = new ReadableStream({ start(c) { c.error(new Error('connection reset')); } });
      return new Response(stream, { status: 206, headers: { 'content-range': `bytes 0-${per - 1}/${SEG_SIZE}`, etag: '"big-v1"' } });
    }
    return segmentSliceResponse(payload, range, '"big-v1"');
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd'), autoRetryDelays: [10] });
    const job = dm.enqueue({ name: 'big', url: 'https://cdn.example.com/big.bin' });
    await waitFor(() => job.status === 'done', 30000);
    assert.equal(fs.readFileSync(job.filePath).equals(payload), true, 'file assembles correctly after retry');
    const secondProbe = ranges.indexOf('bytes=0-0', 1);
    assert.ok(secondProbe > 0, 'a second attempt ran after the segment failure');
    const refetched = ranges.slice(secondProbe + 1)
      .reduce((n, r) => (r === 'bytes=0-0' ? n : n + rangeLength(r, SEG_SIZE)), 0);
    assert.ok(refetched <= per, `retry refetched only the failed segment (${refetched} bytes), not the whole file`);
    assert.equal(job.autoRetries, 1, 'one automatic retry was consumed');
  } finally {
    restore();
  }
});

test('segmented resume whose etag no longer matches discards staging and restarts cleanly', async () => {
  const dir = tmp();
  const payload = makePattern(SEG_SIZE);
  const per = Math.ceil(SEG_SIZE / 8);
  let currentEtag = '"big-v1"';
  let failBudget = 3;
  let probes = 0;
  let retryBytes = 0;
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    if (range === 'bytes=0-0') {
      probes += 1;
      return segmentProbeResponse(payload, currentEtag);
    }
    if (probes >= 2) retryBytes += rangeLength(range, SEG_SIZE);
    const m = /^bytes=(\d+)-(\d*)$/.exec(range || '');
    const start = m ? Number(m[1]) : -1;
    if (failBudget > 0 && start === 0) {
      failBudget -= 1;
      if (failBudget === 0) currentEtag = '"big-v2"'; // origin now serves a DIFFERENT file at the same URL
      const stream = new ReadableStream({ start(c) { c.error(new Error('connection reset')); } });
      return new Response(stream, { status: 206, headers: { 'content-range': `bytes 0-${per - 1}/${SEG_SIZE}`, etag: currentEtag } });
    }
    return segmentSliceResponse(payload, range, currentEtag);
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd'), autoRetryDelays: [10] });
    const job = dm.enqueue({ name: 'big', url: 'https://cdn.example.com/big.bin' });
    await waitFor(() => ['done', 'error'].includes(job.status), 30000);
    assert.equal(job.status, 'done', `restart after etag change failed: ${job.error}`);
    assert.equal(probes >= 2, true, 'an automatic retry re-probed the origin');
    assert.equal(fs.readFileSync(job.filePath).equals(payload), true, 'never splices mismatched bytes');
    assert.ok(retryBytes >= SEG_SIZE, `retry redrew the whole file (${retryBytes} bytes), not a partial splice`);
  } finally {
    restore();
  }
});

test('an origin that ignores Range falls back to the single-stream path', async () => {
  const dir = tmp();
  const body = 'rangeless-origin-bytes';
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    ranges.push(opts.headers && opts.headers.Range);
    return streamResponse([body], { contentLength: body.length });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd') });
    const job = dm.enqueue({ name: 'plain', url: 'https://cdn.example.com/plain.bin' });
    await waitFor(() => job.status === 'done');
    assert.equal(fs.readFileSync(job.filePath, 'utf8'), body);
    assert.equal(ranges.filter((r) => r === 'bytes=0-0').length >= 1, true, 'range probe was attempted first');
    assert.equal(ranges.filter((r) => r && r !== 'bytes=0-0').length, 0, 'no segmented ranges were issued');
  } finally {
    restore();
  }
});


test('a segmented download interrupted before quit resumes from its saved per-segment offsets', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const payload = makePattern(SEG_SIZE);
  const per = Math.ceil(SEG_SIZE / 8);
  const filePath = path.join(downloadsDir, 'big.bin');
  // Simulate the state after a crash: the .part was pre-sized by the segmented
  // engine; only the first 7 segments hold real bytes; resume state persisted.
  const part = Buffer.alloc(SEG_SIZE);
  payload.copy(part, 0, 0, 7 * per);
  fs.writeFileSync(`${filePath}.part`, part);
  const resume = {
    version: 1,
    etag: '"big-v1"',
    lastModified: 'Wed, 01 Jan 2025 00:00:00 GMT',
    totalBytes: SEG_SIZE,
    segments: Array.from({ length: 8 }, (_, i) => {
      const start = i * per;
      const end = Math.min(SEG_SIZE - 1, start + per - 1);
      const len = end - start + 1;
      const done = i < 7;
      return { start, end, received: done ? len : 0, done };
    }),
  };
  const id = 'seg-resume-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'big', url: 'https://cdn.example.com/big.bin', headers: {},
    filePath, progress: 0.875, receivedBytes: 7 * per, totalBytes: SEG_SIZE,
    etag: '"big-v1"', lastModified: 'Wed, 01 Jan 2025 00:00:00 GMT',
    status: 'interrupted', createdAt: Date.now(), resume,
  }]));
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range);
    if (range === 'bytes=0-0') return segmentProbeResponse(payload, '"big-v1"');
    return segmentSliceResponse(payload, range, '"big-v1"');
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status), 15000);
    assert.equal(dm.list()[0].status, 'done', `resume failed: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath).equals(payload), true);
    const segmentCalls = ranges.filter((r) => r !== 'bytes=0-0');
    assert.equal(segmentCalls.length, 1, `only the unfinished segment was refetched, got: ${segmentCalls.join(', ')}`);
    assert.ok(segmentCalls[0].startsWith(`bytes=${7 * per}-`), `resume started at the first missing byte (${segmentCalls[0]})`);
  } finally {
    restore();
  }
});

test('a validator-less segmented resume is refused — staging is dropped and the file re-downloaded', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const payload = makePattern(SEG_SIZE);
  const per = Math.ceil(SEG_SIZE / 8);
  const filePath = path.join(downloadsDir, 'big-noval.bin');
  // Crash-shaped state from a validator-less origin: staged bytes may be a
  // superseded same-size file. They must NOT be adopted.
  fs.writeFileSync(`${filePath}.part`, Buffer.alloc(SEG_SIZE)); // zeros ≠ payload
  const resume = {
    version: 1,
    etag: null,
    lastModified: null,
    totalBytes: SEG_SIZE,
    segments: Array.from({ length: 8 }, (_, i) => {
      const start = i * per;
      const end = Math.min(SEG_SIZE - 1, start + per - 1);
      const len = end - start + 1;
      const done = i < 7;
      return { start, end, received: done ? len : 0, done };
    }),
  };
  const id = 'seg-resume-noval-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'big-noval', url: 'https://cdn.example.com/big-noval.bin', headers: {},
    filePath, progress: 0.875, receivedBytes: 7 * per, totalBytes: SEG_SIZE,
    etag: null, lastModified: null,
    status: 'interrupted', createdAt: Date.now(), resume,
  }]));
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range || null);
    if (range === 'bytes=0-0') return segmentProbeNoValidator(payload);
    return segmentSliceNoValidator(payload, range);
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status), 30000);
    assert.equal(dm.list()[0].status, 'done', `resume failed: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath).equals(payload), true, 'unverifiable staging bytes must never be adopted');
    const refetched = ranges.filter((r) => r !== 'bytes=0-0').reduce((n, r) => n + rangeLength(r, SEG_SIZE), 0);
    assert.equal(refetched, SEG_SIZE, 'the whole file must be re-drawn when identity cannot be verified');
  } finally { restore(); }
});

test('a segmented resume whose Last-Modified no longer matches discards staging and restarts cleanly', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'd');
  const stateFile = path.join(dir, 'downloads.json');
  fs.mkdirSync(downloadsDir, { recursive: true });
  const payload = makePattern(SEG_SIZE);
  const per = Math.ceil(SEG_SIZE / 8);
  const filePath = path.join(downloadsDir, 'big-lm.bin');
  fs.writeFileSync(`${filePath}.part`, Buffer.alloc(SEG_SIZE)); // zeros ≠ payload
  const savedLastModified = 'Wed, 01 Jan 2025 00:00:00 GMT';
  const resume = {
    version: 1,
    etag: null,
    lastModified: savedLastModified,
    totalBytes: SEG_SIZE,
    segments: Array.from({ length: 8 }, (_, i) => {
      const start = i * per;
      const end = Math.min(SEG_SIZE - 1, start + per - 1);
      const len = end - start + 1;
      const done = i < 7;
      return { start, end, received: done ? len : 0, done };
    }),
  };
  const id = 'seg-resume-lm-id';
  fs.writeFileSync(stateFile, JSON.stringify([{
    id, name: 'big-lm', url: 'https://cdn.example.com/big-lm.bin', headers: {},
    filePath, progress: 0.875, receivedBytes: 7 * per, totalBytes: SEG_SIZE,
    etag: null, lastModified: savedLastModified,
    status: 'interrupted', createdAt: Date.now(), resume,
  }]));
  const currentLastModified = 'Thu, 02 Jan 2025 00:00:00 GMT';
  const ranges = [];
  const restore = stubFetch(async (_url, opts = {}) => {
    const range = opts.headers && opts.headers.Range;
    ranges.push(range || null);
    if (range === 'bytes=0-0') {
      return new Response(payload.subarray(0, 1), {
        status: 206,
        headers: { 'content-range': `bytes 0-0/${payload.length}`, 'content-length': '1', 'last-modified': currentLastModified },
      });
    }
    // Same URL, different content (validator-less slices): identity cannot be re-verified per segment.
    const m = /^bytes=(\d+)-(\d*)$/.exec(range || '');
    if (!m) return new Response('bad range', { status: 400 });
    const start = Number(m[1]);
    const end = Math.min(m[2] === '' ? payload.length - 1 : Number(m[2]), payload.length - 1);
    const slice = payload.subarray(start, end + 1);
    return new Response(slice, {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${payload.length}`, 'content-length': String(slice.length), 'last-modified': currentLastModified },
    });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, stateFile });
    assert.equal(dm.retry(id).ok, true);
    await waitFor(() => ['done', 'error'].includes(dm.list()[0].status), 30000);
    assert.equal(dm.list()[0].status, 'done', `restart failed: ${dm.list()[0].error}`);
    assert.equal(fs.readFileSync(filePath).equals(payload), true, 'a changed representation must never splice into staging');
    const refetched = ranges.filter((r) => r !== 'bytes=0-0').reduce((n, r) => n + rangeLength(r, SEG_SIZE), 0);
    assert.equal(refetched, SEG_SIZE, 'the whole file must be re-drawn after a validator disagreement');
  } finally { restore(); }
});

/* ───────────────────────── HLS/DASH remux (ffmpeg) ───────────────────────── */
const { EventEmitter } = require('events');

/** A fake ffmpeg child. Writes `bytes` to the output path (last arg), feeds
 *  `durationText` through stderr and the given out_time_us through stdout,
 *  then closes with `code`/`signal` — unless `manual: true`, in which case the
 *  test drives close() itself. */
function fakeFfmpegChild(spawnCalls, { bytes = 'remuxed-bytes', outTimeUs = 5000000, durationText = 'Duration: 00:00:05.00, start: 0.000000\n', code = 0, signal = null, stderrTail = null, manual = false } = {}) {
  return (cmd, args) => {
    spawnCalls.push({ cmd, args });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    const outPath = args[args.length - 1];
    child.kill = () => { child.__killed = true; child.emit('close', -1, 'SIGKILL'); return true; };
    if (!manual) {
      process.nextTick(() => {
        try { fs.writeFileSync(outPath, bytes); } catch { /* test asserts on filesystem */ }
        if (durationText) child.stderr.emit('data', Buffer.from(durationText));
        if (stderrTail) child.stderr.emit('data', Buffer.from(stderrTail));
        if (outTimeUs != null) child.stdout.emit('data', Buffer.from(`out_time_us=${outTimeUs}\n`));
        child.emit('close', code, signal);
      });
    }
    return child;
  };
}

test('HLS remux job shells out to ffmpeg with stream-copy args and lands done', async () => {
  const dir = tmp();
  const stateFile = path.join(dir, 'downloads.json');
  const spawnCalls = [];
  const dm = new DownloadManager({
    getDownloadDir: () => path.join(dir, 'd'),
    stateFile,
    getFfmpegPath: () => '/fake/ffmpeg',
    spawnImpl: fakeFfmpegChild(spawnCalls),
  });
  const job = dm.enqueue({ name: 'Episode 1', url: 'https://cdn.example.com/master.m3u8', ffmpeg: true });
  await waitFor(() => job.status === 'done');
  assert.equal(job.status, 'done');
  assert.ok(fs.existsSync(job.filePath), 'final file exists');
  assert.ok(job.filePath.endsWith('Episode 1.mp4'), `remux forces .mp4: ${job.filePath}`);
  assert.equal(job.name, 'Episode 1');
  assert.equal(fs.readFileSync(job.filePath, 'utf8'), 'remuxed-bytes');
  assert.equal(job.progress, 1);
  assert.equal(job.receivedBytes, String('remuxed-bytes').length);
  assert.equal(spawnCalls.length, 1);
  const args = spawnCalls[0].args.join(' ');
  assert.match(args, /-c copy/);
  assert.match(args, /-movflags frag_keyframe\+empty_moov\+default_base_moof/, 'writes a fragmented MP4 — a playable fMP4 prefix while the remux is still running');
  assert.match(args, /-progress pipe:1/);
  assert.match(args, /-map 0:v\?/);
  assert.match(args, /-f mp4/);
  assert.match(args, /\.part( |$)/, 'writes to the .part staging file');
  assert.equal(spawnCalls[0].cmd, '/fake/ffmpeg');
  dm.flush();
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.equal(persisted[0].ffmpeg, true, 'remux flag survives persistence');
});

test('remux failure with a permanent ffmpeg reason is NOT auto-retried; partial removed', async () => {
  const dir = tmp();
  const spawnCalls = [];
  const dm = new DownloadManager({
    getDownloadDir: () => path.join(dir, 'd'),
    autoRetryDelays: [10, 20],
    getFfmpegPath: () => '/fake/ffmpeg',
    spawnImpl: fakeFfmpegChild(spawnCalls, { code: 1, outTimeUs: null, durationText: null, stderrTail: 'moov atom not found\n' }),
  });
  const job = dm.enqueue({ name: 'Broken', url: 'https://cdn.example.com/master.m3u8', ffmpeg: true });
  await waitFor(() => job.status === 'error');
  assert.match(job.error, /moov atom not found/);
  assert.equal(spawnCalls.length, 1, 'permanent failure is not retried');
  assert.equal(fs.existsSync(`${job.filePath}.part`), false, 'partial is cleaned up');
});

test('remux failure with network wording IS auto-retried, then lands in error', async () => {
  const dir = tmp();
  const spawnCalls = [];
  const dm = new DownloadManager({
    getDownloadDir: () => path.join(dir, 'd'),
    autoRetryDelays: [10, 20],
    getFfmpegPath: () => '/fake/ffmpeg',
    spawnImpl: fakeFfmpegChild(spawnCalls, { code: 1, outTimeUs: null, durationText: null, stderrTail: 'Connection reset by peer\n' }),
  });
  const job = dm.enqueue({ name: 'Flaky', url: 'https://cdn.example.com/master.m3u8', ffmpeg: true });
  await waitFor(() => job.status === 'error');
  assert.equal(spawnCalls.length, 3, 'initial attempt plus two retries');
  assert.match(job.error, /Connection reset by peer/);
});

test('cancelling a remux job kills the ffmpeg child and removes the partial', async () => {
  const dir = tmp();
  const spawnCalls = [];
  const dm = new DownloadManager({
    getDownloadDir: () => path.join(dir, 'd'),
    getFfmpegPath: () => '/fake/ffmpeg',
    spawnImpl: fakeFfmpegChild(spawnCalls, { manual: true, durationText: null, outTimeUs: null }),
  });
  // pre-create the partial so there is something to clean
  const job = dm.enqueue({ name: 'CancelMe', url: 'https://cdn.example.com/master.m3u8', ffmpeg: true });
  await waitFor(() => job.status === 'downloading');
  assert.equal(spawnCalls.length, 1);
  const ok = dm.cancel(job.id);
  assert.equal(ok.ok, true);
  await waitFor(() => job.status === 'cancelled');
  assert.equal(fs.existsSync(`${job.filePath}.part`), false, 'partial removed after cancel');
});

test('remux job without ffmpeg available fails with a clear message, no spawn', async () => {
  const dir = tmp();
  const spawnCalls = [];
  const dm = new DownloadManager({
    getDownloadDir: () => path.join(dir, 'd'),
    autoRetryDelays: [10, 20],
    getFfmpegPath: () => null,
    spawnImpl: fakeFfmpegChild(spawnCalls),
  });
  const job = dm.enqueue({ name: 'NoFfmpeg', url: 'https://cdn.example.com/master.m3u8', ffmpeg: true });
  await waitFor(() => job.status === 'error');
  assert.equal(spawnCalls.length, 0, 'ffmpeg was never spawned');
  assert.match(job.error, /ffmpeg/i);
});

test('parseM3u8Duration sums EXTINF across a VOD playlist, ignores masters', () => {
  const vod = '#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:9.009,\nseg00.ts\n#EXTINF:9.009,\nseg01.ts\n#EXTINF:5.5,\nseg02.ts\n#EXT-X-ENDLIST\n';
  assert.equal(Math.round(parseM3u8Duration(vod) * 1000) / 1000, 23.518);
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=1920x1080\n1080/index.m3u8\n';
  assert.equal(parseM3u8Duration(master), null);
  assert.equal(parseM3u8Duration('not a playlist'), null);
});

test('parseMpdDuration reads mediaPresentationDuration, needs an MPD', () => {
  assert.equal(parseMpdDuration('<MPD mediaPresentationDuration="PT2H25M10S" type="static">'), 8700 + 10);
  assert.equal(parseMpdDuration('<MPD mediaPresentationDuration="PT44M30.5S">'), 44 * 60 + 30.5);
  assert.equal(parseMpdDuration('<MPD type="dynamic">'), null);
  assert.equal(parseMpdDuration('#EXTM3U'), null);
});

test('remove(id) cancels an active download and drops it from the registry in one call', async () => {
  const dir = tmp();
  const stateFile = path.join(dir, 'downloads.json');
  const restore = stubFetch((url, opts = {}) => new Promise((_, reject) => {
    opts.signal?.addEventListener('abort', () => reject(new Error('cancelled')));
  }));
  try {
    const dm = new DownloadManager({ getDownloadDir: () => path.join(dir, 'd'), stateFile });
    const job = dm.enqueue({ name: 'active', url: 'https://cdn.example.com/active.mp4' });
    await waitFor(() => dm.list()[0] && ['queued', 'downloading'].includes(dm.list()[0].status));
    assert.equal(dm.remove(job.id, { deleteFile: false }).ok, true);
    assert.equal(dm.list().length, 0, 'the active download is gone from the list, not merely cancelled');
    dm.flush();
    const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(persisted.length, 0, 'the removal is persisted');
  } finally {
    restore();
  }
});

test('removing an active job and re-enqueueing the same name does not let the old unwind delete the new .part', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'downloads');
  const stateFile = path.join(dir, 'downloads.json');
  let realStreams = 0;
  let slowController = null;
  const restore = stubFetch(async (url, opts = {}) => {
    const range = opts && opts.headers && opts.headers.Range;
    if (range === 'bytes=0-0') {
      // The segmented downloader always probes first — answering 200 keeps the
      // origin "not range-capable" so every job falls back to the single-stream path.
      return new Response('not-range-capable', { status: 200 });
    }
    realStreams += 1;
    if (realStreams === 1) {
      const stream = new ReadableStream({
        start(controller) {
          slowController = controller;
          controller.enqueue(Buffer.from('OLD-DATA')); // first job creates its .part, then hangs
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-length': '999999' } });
    }
    return streamResponse(['NEW-DATA'], { contentLength: 8 });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, onUpdate: () => {}, stateFile });
    const first = dm.enqueue({ name: 'movie', url: 'https://cdn.example.com/movie.mp4' });
    await waitFor(() => realStreams === 1 && first.filePath && fs.existsSync(`${first.filePath}.part`));
    const removed = dm.remove(first.id);
    assert.equal(removed.ok, true);
    const second = dm.enqueue({ name: 'movie', url: 'https://cdn.example.com/movie.mp4' });
    assert.equal(second.filePath, first.filePath, 'the freed path is reused by the same-name job');
    // Unwind the removed job NOW — after the new job claimed the same path.
    slowController.error(new Error('cancelled'));
    await waitFor(() => second.status === 'done' || second.status === 'error');
    assert.equal(second.status, 'done', "the removed job's cancellation cleanup must not delete the new job's staging file");
    assert.equal(fs.readFileSync(second.filePath, 'utf8'), 'NEW-DATA');
    dm.flush();
  } finally {
    restore();
  }
});

test('cancel followed immediately by retry does not run the same job twice concurrently', async () => {
  const dir = tmp();
  const downloadsDir = path.join(dir, 'downloads');
  const stateFile = path.join(dir, 'downloads.json');
  let bodyCalls = 0;
  let slowController = null;
  const restore = stubFetch(async (url, opts = {}) => {
    const range = opts && opts.headers && opts.headers.Range;
    if (range === 'bytes=0-0') return new Response('not-range-capable', { status: 200 });
    bodyCalls += 1;
    if (bodyCalls === 1) {
      const stream = new ReadableStream({
        start(controller) {
          slowController = controller;
          controller.enqueue(Buffer.from('PART-1'));
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-length': '999999' } });
    }
    return streamResponse(['PART-2'], { contentLength: 6 });
  });
  try {
    const dm = new DownloadManager({ getDownloadDir: () => downloadsDir, onUpdate: () => {}, stateFile });
    const job = dm.enqueue({ name: 'movie', url: 'https://cdn.example.com/movie.mp4' });
    await waitFor(() => bodyCalls === 1 && fs.existsSync(`${job.filePath}.part`));
    dm.cancel(job.id);
    // Retry immediately — before the cancelled run has finished unwinding.
    const retry = dm.retry(job.id);
    assert.equal(retry.ok, true, 'retry is accepted');
    assert.equal(retry.deferred, true, 'retry is deferred while the cancelled run unwinds');
    assert.equal(bodyCalls, 1, 'no second execution starts until the unwind is over');
    slowController.error(new Error('cancelled'));
    await waitFor(() => job.status === 'done' || job.status === 'error');
    assert.equal(bodyCalls, 2, 'exactly one retry execution ran, after the unwind');
    assert.equal(job.status, 'done', 'the deferred retry completed the download');
    assert.equal(fs.readFileSync(job.filePath, 'utf8'), 'PART-2');
    dm.flush();
  } finally {
    restore();
  }
});

test('flush() SIGKILLs an in-flight ffmpeg remux; the job persists as interrupted for a clean resume', async () => {
  const dir = tmp();
  const stateFile = path.join(dir, 'downloads.json');
  let child = null;
  const dm = new DownloadManager({
    getDownloadDir: () => path.join(dir, 'd'),
    stateFile,
    getFfmpegPath: () => '/fake/ffmpeg',
    spawnImpl: () => {
      child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = (signal) => {
        child.__killed = signal;
        process.nextTick(() => child.emit('close', -1, signal));
        return true;
      };
      return child;
    },
  });
  const job = dm.enqueue({ name: 'Shutdown Remux', url: 'https://cdn.example.com/live.m3u8', ffmpeg: true });
  await waitFor(() => child !== null);
  dm.flush(); // the app is quitting — no encoder may outlive it
  assert.equal(child.__killed, 'SIGKILL', 'flush() SIGKILLed the ffmpeg child');
  await waitFor(() => job.status === 'interrupted');
  assert.equal(job.powerInterrupted, false, 'sleep-shutdown marker consumed by the failure path');
  const persisted = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const entry = persisted.find((j) => j.id === job.id);
  assert.ok(entry, 'the remux job was persisted');
  assert.equal(entry.status, 'interrupted', 'persisted as interrupted so resumeInterrupted() picks it up on next launch');
});
