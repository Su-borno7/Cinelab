'use strict';
/**
 * Cinelab — main-process side of the Java bridge.
 *
 * The bridge is a small JVM program (see bridge/) that loads CloudStream `.cs3`
 * extensions (dex → jar translation, JVM build of the extension API, stubbed
 * Android classes) and answers JSON calls over loopback HTTP.
 *
 * The Electron app talks to it at http://127.0.0.1:<port>. If Java or the bridge
 * payload is missing, every call returns a structured error and the rest of the
 * app keeps working (repository management, downloads, library are unaffected).
 */
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const BRIDGE_MAIN_CLASS = 'com.cinelab.bridge.Main';

class Bridge {
  /**
   * @param {object} opts
   *   resourcesPath: process.resourcesPath equivalent (electron app.getPath('exe') dir fallback for dev)
   *   devBridgeDir:  optional path to a gradle installDist folder (dev builds)
   *   userDataDir:   for logs + caches passed to the bridge
   *   pluginsDir:    absolute folder holding the user's .cs3 plugins; the bridge refuses /reload paths outside it
   *   onLog: (line) => void
   */
  constructor({ resourcesPath, devBridgeDir, userDataDir, pluginsDir, onLog, startTimeoutMs, stopGraceMs }) {
    this.resourcesPath = resourcesPath;
    this.devBridgeDir = devBridgeDir || null;
    this.userDataDir = userDataDir;
    this.pluginsDir = pluginsDir || null;
    this.onLog = onLog || (() => {});
    // How long to wait for CINELAB_PORT before declaring the JVM wedged. Injectable for tests.
    this.startTimeoutMs = Number.isFinite(startTimeoutMs) && startTimeoutMs > 0 ? startTimeoutMs : 60000;
    // SIGTERM → SIGKILL escalation window for stop(). Injectable for tests.
    this.stopGraceMs = Number.isFinite(stopGraceMs) && stopGraceMs > 0 ? stopGraceMs : 1500;
    this.proc = null;
    this.port = null;
    this.ready = false;
    this.lastError = null;
    this._readyPromise = null;
    this.logs = [];
    // Per-session secret shared with the JVM process; the bridge refuses requests without it
    this.token = crypto.randomBytes(24).toString('hex');
  }

  _log(line) {
    const text = String(line).replace(/\n$/, '');
    this.logs.push(text);
    if (this.logs.length > 500) this.logs.shift();
    this.onLog(text);
  }

  /** Locate a Java runtime: bundled JRE (packaged app), else JAVA_HOME, else PATH. */
  findJava() {
    const bundled = path.join(this.resourcesPath, 'jre');
    const exe = process.platform === 'win32' ? 'java.exe' : 'java';
    const unixBundled = path.join(bundled, 'bin', exe);
    if (fs.existsSync(unixBundled)) return unixBundled;
    if (process.env.JAVA_HOME) {
      const p = path.join(process.env.JAVA_HOME, 'bin', exe);
      if (fs.existsSync(p)) return p;
    }
    const probe = spawnSync(exe, ['-version'], { stdio: 'ignore' });
    if (probe.status === 0) return exe;
    return null;
  }

  /** Locate the bridge payload: {libDir} with *.jar files. */
  findBridgeLib() {
    const candidates = [];
    if (this.devBridgeDir) candidates.push(path.join(this.devBridgeDir, 'lib'));
    candidates.push(path.join(this.resourcesPath, 'bridge', 'lib'));
    candidates.push(path.join(this.resourcesPath, 'app.asar.unpacked', 'bridge', 'lib'));
    for (const dir of candidates) {
      try {
        if (fs.existsSync(dir) && fs.readdirSync(dir).some((f) => f.endsWith('.jar'))) return dir;
      } catch { /* keep looking */ }
    }
    return null;
  }

  status() {
    return {
      java: !!this.findJava(),
      bridgePayload: !!this.findBridgeLib(),
      running: !!this.proc && this.ready,
      port: this.port,
      lastError: this.lastError,
    };
  }

  /** Start the bridge process; resolves to true when it reports CINELAB_PORT. */
  start() {
    this._stopping = false; // an explicit (re)start re-arms the crash-recovery hook
    if (this._readyPromise) return this._readyPromise;
    this._readyPromise = new Promise((resolve) => {
      const java = this.findJava();
      const libDir = this.findBridgeLib();
      if (!java) {
        this.lastError = 'No Java runtime found (this build bundles one — it may be missing or corrupt). Otherwise install Java 21+.';
        this._log('bridge: ' + this.lastError);
        return resolve(false);
      }
      if (!libDir) {
        this.lastError = 'Bridge payload not found (bridge/lib/*.jar missing). Build it with bridge/build.gradle.kts or use an official Cinelab build.';
        this._log('bridge: ' + this.lastError);
        return resolve(false);
      }
      const classpath = path.join(libDir, '*');
      const cacheDir = path.join(this.userDataDir, 'bridge-cache');
      fs.mkdirSync(cacheDir, { recursive: true });
      const args = [
        '-Dfile.encoding=UTF-8',
        '-Djava.awt.headless=true',
        // Plugin bytecode comes from dex2jar and may reference Android classes we only stub.
        '-XX:+UnlockDiagnosticVMOptions',
        '-XX:-BytecodeVerificationRemote',
        '-Xmx768m',
        // short-lived, IO-bound process: favour start-up time over peak JIT throughput
        '-XX:TieredStopAtLevel=1',
        '-XX:+UseSerialGC',
        '-Xshare:auto',
        `-Dcinelab.cache.dir=${cacheDir}`,
        '-cp', classpath,
        BRIDGE_MAIN_CLASS,
        this.userDataDir,
      ];
      this._log(`bridge: launching (${java})`);
      let settled = false;
      const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
      const timer = setTimeout(() => {
        this.lastError = `Bridge did not report its port within ${this.startTimeoutMs}ms`;
        this._log('bridge: ' + this.lastError);
        // The JVM is wedged — SIGKILL it and drop the settled promise so a
        // later start() actually re-spawns instead of reusing the dead one.
        const wedged = this.proc;
        if (wedged) {
          try { wedged.kill('SIGKILL'); } catch { /* already gone */ }
          this.proc = null;
        }
        this.ready = false;
        this._readyPromise = null;
        done(false);
      }, this.startTimeoutMs);
      try {
        const bridgeEnv = { ...process.env, CINELAB_BRIDGE_TOKEN: this.token };
        if (this.pluginsDir) bridgeEnv.CINELAB_PLUGINS_DIR = this.pluginsDir;
        this.proc = spawn(java, args, { stdio: ['ignore', 'pipe', 'pipe'], env: bridgeEnv });
      } catch (err) {
        this.lastError = String(err);
        this._log('bridge: spawn failed: ' + this.lastError);
        clearTimeout(timer);
        return done(false);
      }
      // Buffer per stream and split complete lines only — a CINELAB_PORT marker
      // can arrive split across chunk boundaries, and String(chunk) per chunk
      // would truncate it and wedge startup until the timeout fired.
      const handleLine = (line) => {
        if (!line.trim()) return;
        this._log(line);
        const match = /CINELAB_PORT=(\d+)/.exec(line);
        if (match) {
          this.port = Number(match[1]);
          this.ready = true;
          this.lastError = null;
          clearTimeout(timer);
          done(true);
        }
      };
      const makeStreamHandler = () => {
        let buffer = '';
        const handler = (chunk) => {
          buffer += chunk.toString('utf8');
          const parts = buffer.split(/\r?\n/);
          buffer = parts.pop(); // incomplete tail stays buffered for the next chunk
          for (const line of parts) handleLine(line);
        };
        handler.flush = () => {
          if (buffer.trim()) handleLine(buffer);
          buffer = '';
        };
        return handler;
      };
      const onStdout = makeStreamHandler();
      const onStderr = makeStreamHandler();
      this.proc.stdout.on('data', onStdout);
      this.proc.stderr.on('data', onStderr);
      this.proc.stdout.on('end', onStdout.flush);
      this.proc.stderr.on('end', onStderr.flush);
      this.proc.on('exit', (code) => {
        this._log(`bridge: exited with code ${code}`);
        const wasReady = this.ready;
        this.ready = false;
        this.proc = null;
        if (!settled) {
          this.lastError = `Bridge exited early (code ${code}). See logs.`;
          clearTimeout(timer);
          done(false);
        }
        this._readyPromise = null; // allow restart
        if (wasReady && !this._stopping && typeof this.onUnexpectedExit === 'function') {
          // OOM / plugin System.exit / native crash — the desktop app restarts the
          // bridge and re-applies the enabled plugin set (see main.js).
          try { this.onUnexpectedExit(code); } catch { /* recovery is best effort */ }
        }
      });
      this.proc.on('error', (err) => {
        this.lastError = String(err);
        this._log('bridge: ' + this.lastError);
        clearTimeout(timer);
        this.ready = false;
        this.proc = null;
        this._readyPromise = null; // allow restart
        done(false);
      });
    });
    return this._readyPromise;
  }

  stop() {
    this._stopping = true;
    const proc = this.proc;
    if (proc) {
      try { proc.kill('SIGTERM'); } catch { /* already gone */ }
      // Give the JVM a short grace window to shut down cleanly, then SIGKILL it
      // so a wedged bridge can never outlive the app as an orphan.
      const killer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch { /* already exited */ }
      }, this.stopGraceMs);
      if (killer.unref) killer.unref();
      try { proc.once('exit', () => clearTimeout(killer)); } catch { clearTimeout(killer); }
      this.proc = null;
    }
    this.ready = false;
    this.port = null;
    this._readyPromise = null;
  }

  async _request(method, route, body, { timeout = 60000 } = {}) {
    if (!this.ready || !this.port) {
      const started = await this.start();
      if (!started) throw new Error(this.lastError || 'Bridge unavailable');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('Bridge request timed out')), timeout);
    try {
      const res = await fetch(`http://127.0.0.1:${this.port}${route}`, {
        method,
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Cinelab-Token': this.token },
        body: body == null ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
      if (!res.ok) {
        const message = (json && (json.error || json.message)) || `Bridge HTTP ${res.status}`;
        throw new Error(message);
      }
      return json;
    } finally {
      clearTimeout(timer);
    }
  }

  health() { return this._request('GET', '/health', null, { timeout: 5000 }); }

  /** Replace the loaded plugin set. Returns { providers, failed }. */
  async reloadPlugins(plugins) {
    return this._request('POST', '/reload', { plugins }, { timeout: 180000 });
  }

  providers() { return this._request('GET', '/providers', null, { timeout: 15000 }); }

  home(providerInternalName, page = 1) { return this._request('POST', '/home', { provider: providerInternalName, page }, { timeout: 60000 }); }

  search(query, providerInternalName, page = 1) { return this._request('POST', '/search', { query, provider: providerInternalName, page }, { timeout: 60000 }); }

  load(providerInternalName, url) { return this._request('POST', '/load', { provider: providerInternalName, url }, { timeout: 60000 }); }

  loadLinks(providerInternalName, data, episode) { return this._request('POST', '/loadlinks', { provider: providerInternalName, data, episode: episode == null ? null : String(episode) }, { timeout: 120000 }); }
}

module.exports = { Bridge };
