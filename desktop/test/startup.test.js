'use strict';
/**
 * Main-process startup smoke test. The packaged app is never launched in CI,
 * and a fatal error inside the whenReady() chain used to mean a silent
 * no-window launch (v1.0.20: ReferenceError on a const used before its
 * declaration). This harness stubs Electron + every module main.js requires,
 * runs the real startup chain, and asserts the window actually came up.
 */
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

const flush = async (ticks = 30) => {
  for (let i = 0; i < ticks; i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setImmediate(resolve));
  }
};

test('main-process startup chain creates the window instead of dying silently', async () => {
  const showErrorBoxCalls = [];
  let browserWindowCount = 0;
  let webContentsLoadedFile = null;
  let handledIpcCount = 0;

  const smokeRoot = '/tmp/cinelab-startup-smoke';
  class FakeBrowserWindow {
    constructor(opts) {
      browserWindowCount += 1;
      this.opts = opts;
      this.webContents = {
        send: () => {},
        on: () => {},
        setWindowOpenHandler: () => {},
        openDevTools: () => {},
      };
    }

    on() { /* ready-to-show/maximize hooks are irrelevant under the stub */ }

    once() {}

    show() {}

    focus() {}

    isDestroyed() { return false; }

    loadFile(file) {
      webContentsLoadedFile = file;
      return Promise.resolve();
    }

    static getAllWindows() { return []; }
  }

  const electronStub = {
    app: {
      isPackaged: false,
      whenReady: () => Promise.resolve(),
      on: () => {},
      once: () => {},
      setPath: () => {},
      setName: () => {},
      getPath: () => smokeRoot,
      getVersion: () => '1.0.20-smoke',
      commandLine: { appendSwitch: () => {} },
      quit: () => {},
    },
    BrowserWindow: FakeBrowserWindow,
    ipcMain: {
      handle: () => { handledIpcCount += 1; },
      on: () => {},
      removeHandler: () => {},
    },
    shell: {
      openExternal: async () => {},
      openPath: async () => '',
      showItemInFolder: () => {},
    },
    dialog: {
      showErrorBox: (title, content) => { showErrorBoxCalls.push({ title, content }); },
      showOpenDialog: async () => ({ canceled: true }),
      showSaveDialog: async () => ({ canceled: true }),
      showMessageBox: async () => ({ response: 0 }),
    },
    nativeTheme: { themeSource: 'dark' },
  };

  const moduleStubs = new Map(Object.entries({
    electron: electronStub,
    './store': {
      AppState: class {
        getSettings() { return { theme: 'dark', checkUpdatesOnLaunch: false }; }

        getFlag() { return true; } // catalog seed already applied

        getDownloadDirSetting() { return null; }
      },
      toPublicSettings: (s) => s,
    },
    './extensions': {
      ExtensionManager: class {
        static catalog() { return []; }

        enabledPluginPaths() { return []; }

        reloadPlugins() { return Promise.resolve([]); }
      },
    },
    './bridge': {
      Bridge: class {
        start() { return Promise.resolve(true); }

        stop() {}

        reloadPlugins() { return Promise.resolve({ updated: 0 }); }
      },
    },
    './proxy': {
      MediaProxy: class {
        async start() {}

        stop() {}
      },
    },
    './downloads': {
      DownloadManager: class {
        flush() {}

        list() { return []; }
      },
    },
    './sourceHealthStore': { SourceHealthStore: class {} },
    './updateCheck': { checkForUpdates: async () => null, setSkipped: () => {} },
    './autoupdate': { createAutoUpdater: () => null, RELEASES_URL: 'https://example.invalid' },
    './transcode': {
      resolveFfmpegPaths: () => ({ ffmpeg: '/fake/ffmpeg', ffprobe: '/fake/ffprobe' }),
      ffmpegAvailable: async () => false,
      probeRemote: async () => null,
      inputArgs: () => [],
      buildFfmpegArgs: () => [],
      parseProbeJson: () => null,
      pickPlaybackMode: () => 'legacy',
      isUnsupportedVideo: () => false,
      UNSUPPORTED_AUDIO: [],
      UNSUPPORTED_CONTAINER: [],
      REENCODE_VIDEO: [],
    },
    './reachability': {
      Reachability: class {
        probeInBackground() { return Promise.resolve(true); }

        status() { return { consecutiveFailures: 0 }; }

        undoAutoProxy() {}
      },
    },
    './backupImport': { analyzeBackup: () => ({}), applyImport: () => ({}) },
    './tmdb': { hasKey: async () => false, search: async () => ({}), list: async () => ({}), bestMatch: async () => null },
    './skip': { segmentsForEpisode: async () => [] },
    './trakt': {
      status: async () => ({}),
      beginDeviceSignIn: async () => ({}),
      signOut: async () => {},
      scrobbleStop: async () => {},
      scrobbleStart: async () => {},
    },
  }));

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (moduleStubs.has(request)) return moduleStubs.get(request);
    return originalLoad.apply(this, arguments);
  };
  try {
    // eslint-disable-next-line import/no-dynamic-require, global-require
    require('../src/main/main.js'); // executes the module, boots whenReady()
    await flush();
  } finally {
    Module._load = originalLoad;
  }

  assert.equal(showErrorBoxCalls.length, 0, `"failed to start" dialog must not fire; got: ${JSON.stringify(showErrorBoxCalls)}`);
  assert.equal(browserWindowCount, 1, 'exactly one BrowserWindow must be created');
  assert.ok(webContentsLoadedFile && webContentsLoadedFile.endsWith('index.html'), 'the renderer entry must be loaded');
  assert.ok(handledIpcCount > 50, `registerIpc must wire up the IPC surface (got ${handledIpcCount} handlers)`);
});
