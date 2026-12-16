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

const { DownloadManager, sanitizeFileName, INTERRUPT_ERROR } = require('../src/main/downloads');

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
  const restore = stubFetch(async () => { calls += 1; return new Response('nope', { status: 500 }); });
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
  const restore = stubFetch(async () => {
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