'use strict';
/**
 * Bridge (JVM sidecar) unit tests — spawn is faked, so no Java or network
 * access is needed. Covers the startup handshake hardening:
 *   - CINELAB_PORT split across stdout/stderr chunks is reassembled before matching
 *   - startup timeout SIGKILLs the JVM and lets start() be retried
 *   - the process error event clears the ready promise so retries work
 *   - stop() SIGTERMs, then escalates to SIGKILL when the JVM ignores it
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');

/** Swap child_process.spawn before bridge.js is required; restored on cleanup. */
function freshBridge(fakeSpawn) {
  const cp = require('child_process');
  const originalSpawn = cp.spawn;
  const originalSync = cp.spawnSync;
  cp.spawn = fakeSpawn;
  cp.spawnSync = () => ({ status: 0 }); // findJava probe succeeds
  delete require.cache[require.resolve('../src/main/bridge')];
  const { Bridge } = require('../src/main/bridge');
  cp.spawn = originalSpawn;
  cp.spawnSync = originalSync;
  return Bridge;
}

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-bridge-test-'));
}

/** A fake JVM child that lets the test drive stdout/stderr/exit by hand. */
function fakeJvm(calls) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.pid = 4242;
  child.kill = (signal) => {
    child.__signals = child.__signals || [];
    child.__signals.push(signal);
    if (callOptions.autoExitOnKill) process.nextTick(() => child.emit('exit', -1));
    return true;
  };
  const callOptions = {};
  const spawnImpl = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    process.nextTick(() => { /* spawn returns, JVM boots asynchronously */ });
    return child;
  };
  return { child, spawnImpl, callOptions };
}

function makeBridge(fakeSpawn, opts = {}) {
  const Bridge = freshBridge(fakeSpawn);
  const bridge = new Bridge({
    resourcesPath: tmpDir(),
    userDataDir: tmpDir(),
    onLog: () => {},
    ...opts,
  });
  bridge.findJava = () => '/fake/java';
  bridge.findBridgeLib = () => '/fake/lib';
  return bridge;
}

test('CINELAB_PORT split across stdout chunks (even mid-digits) is reassembled', async () => {
  const calls = [];
  const { child, spawnImpl } = fakeJvm(calls);
  const bridge = makeBridge(spawnImpl, { startTimeoutMs: 2000 });

  const started = bridge.start();
  process.nextTick(() => {
    child.stdout.write('noise before\nCINE');
    child.stdout.write('LAB_PORT=41');
    child.stdout.write('37\nanother line\n');
  });
  const ok = await started;
  assert.equal(ok, true);
  assert.equal(bridge.port, 4137);
  assert.equal(bridge.ready, true);
});

test('CINELAB_PORT arriving on stderr with \\r\\n line endings is parsed too', async () => {
  const calls = [];
  const { child, spawnImpl } = fakeJvm(calls);
  const bridge = makeBridge(spawnImpl, { startTimeoutMs: 2000 });

  const started = bridge.start();
  process.nextTick(() => {
    child.stderr.write('I/Cinelab: boot\r\nCINELAB_PORT=');
    child.stderr.write('8080\r\n');
  });
  const ok = await started;
  assert.equal(ok, true);
  assert.equal(bridge.port, 8080);
});

test('a CINELAB_PORT with no trailing newline is flushed on stream end', async () => {
  const calls = [];
  const { child, spawnImpl } = fakeJvm(calls);
  const bridge = makeBridge(spawnImpl, { startTimeoutMs: 2000 });

  const started = bridge.start();
  process.nextTick(() => {
    child.stdout.write('CINELAB_PORT=9090'); // no \n — JVM died or never flushed one
    child.stdout.end();
  });
  const ok = await started;
  assert.equal(ok, true);
  assert.equal(bridge.port, 9090);
});

test('startup timeout SIGKILLs the wedged JVM and lets a later start() retry', async () => {
  const calls = [];
  const wedged = fakeJvm(calls);
  const healthy = fakeJvm(calls);
  let attempt = 0;
  const spawnImpl = (...args) => (attempt++ === 0 ? wedged.spawnImpl(...args) : healthy.spawnImpl(...args));
  const Bridge = freshBridge(spawnImpl);
  const bridge = new Bridge({
    resourcesPath: tmpDir(),
    userDataDir: tmpDir(),
    onLog: () => {},
    startTimeoutMs: 60, // the 60 s production timeout is far too long for a test
  });
  bridge.findJava = () => '/fake/java';
  bridge.findBridgeLib = () => '/fake/lib';

  const ok = await bridge.start(); // wedged child never prints its port
  assert.equal(ok, false);
  assert.deepEqual(wedged.child.__signals, ['SIGKILL'], 'wedged JVM is SIGKILLed on timeout');
  assert.equal(bridge._readyPromise, null, 'the settled ready promise is dropped so a retry re-spawns');
  assert.match(bridge.lastError || '', /did not report its port/);

  const retry = bridge.start();
  process.nextTick(() => healthy.child.stdout.write('CINELAB_PORT=7771\n'));
  const ok2 = await retry;
  assert.equal(ok2, true);
  assert.equal(bridge.port, 7771);
  assert.equal(calls.length, 2, 'a fresh JVM was spawned for the retry');
});

test('the process error event clears the ready promise so retries work', async () => {
  const calls = [];
  const { child, spawnImpl } = fakeJvm(calls);
  const bridge = makeBridge(spawnImpl, { startTimeoutMs: 5000 });

  const started = bridge.start();
  process.nextTick(() => child.emit('error', new Error('spawn ENOENT')));
  const ok = await started;
  assert.equal(ok, false);
  assert.equal(bridge._readyPromise, null, 'error clears the stored promise');
  assert.equal(bridge.ready, false);
  assert.equal(bridge.proc, null);
});

test('stop() sends SIGTERM, escalates to SIGKILL after the grace window, and does not escalate when the JVM exits', async () => {
  const calls = [];
  // --- a JVM that exits on SIGTERM
  const tolerant = fakeJvm(calls);
  tolerant.callOptions.autoExitOnKill = true;
  const bridge1 = makeBridge(tolerant.spawnImpl, { stopGraceMs: 50 });
  const started1 = bridge1.start();
  process.nextTick(() => tolerant.child.stdout.write('CINELAB_PORT=6001\n'));
  await started1;
  bridge1.stop();
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(tolerant.child.__signals, ['SIGTERM'], 'no SIGKILL when the JVM exits in time');

  // --- a JVM that ignores SIGTERM
  const stubborn = fakeJvm(calls);
  stubborn.callOptions.autoExitOnKill = false;
  const bridge2 = makeBridge(stubborn.spawnImpl, { stopGraceMs: 40 });
  const started2 = bridge2.start();
  process.nextTick(() => stubborn.child.stdout.write('CINELAB_PORT=6002\n'));
  await started2;
  bridge2.stop();
  assert.deepEqual(stubborn.child.__signals, ['SIGTERM'], 'SIGTERM is sent first');
  await new Promise((r) => setTimeout(r, 150));
  assert.deepEqual(stubborn.child.__signals, ['SIGTERM', 'SIGKILL'], 'SIGKILL follows after the grace window');
});
