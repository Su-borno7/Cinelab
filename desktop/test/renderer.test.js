'use strict';
/**
 * Renderer smoke tests — runs the real index.html + app.js inside jsdom with a
 * fake `window.cinelab` IPC surface. Verifies:
 *   home rows render from the bridge,
 *   search flow renders results → detail navigation,
 *   movie detail → Play opens the player overlay and resolves links,
 *   tv-series detail → episodes render → episode Play resolves links.
 */
const test = require('node:test');
const after = require('node:test').after;
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
const appJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');

function makeFakeApi({ withSecondProvider = false, withThirdProvider = false, failInitialProviders = false, ffmpeg = false, probe = null, deferProviders = false, emptyProviders = false, installedPlugins = null, linkUrl = null, links = null, updateState = null, secretSet = null, checkUpdatesOnLaunch = false, pluginsUpdateAll = null, skipIntroOutro = false, playPreRollIntro = true, initialProgress = null } = {}) {
  const optsFfmpeg = ffmpeg;
  const probeResult = probe || { durationSec: 7200, audioCodec: 'aac', videoCodec: 'h264' };
  const handlers = { extChanged: null };
  const bridgeState = { up: !failInitialProviders };
  const providerGate = { promise: null, release: null };
  const providerPayload = () => ({
    providers: emptyProviders ? [] : [
      {
        internalName: 'fakeprovider', name: 'FakeProvider', mainUrl: 'https://fake.example.com',
        lang: 'en', supportedTypes: ['Movie', 'TvSeries'], hasMainPage: true,
        usesWebView: false, providerType: 'Extractor', vpnStatus: 'None',
        instantLinkLoading: false, hasDownloadSupport: false,
      },
      ...(withSecondProvider ? [{
        internalName: 'fakeprovider2', name: 'FakeProvider Two', mainUrl: 'https://fake2.example.com',
        lang: 'en', supportedTypes: ['Movie'], hasMainPage: true,
        usesWebView: false, providerType: 'Extractor', vpnStatus: 'None',
        instantLinkLoading: false, hasDownloadSupport: false,
      }] : []),
      ...(withThirdProvider ? [{
        internalName: 'fakeprovider3', name: 'FakeProvider Three', mainUrl: 'https://fake3.example.com',
        lang: 'en', supportedTypes: ['Movie'], hasMainPage: true,
        usesWebView: false, providerType: 'Extractor', vpnStatus: 'None',
        instantLinkLoading: false, hasDownloadSupport: false,
      }] : []),
    ],
  });
  const settings = {
    accent: '#E50914', theme: 'premiere', defaultQuality: 'auto', rememberPosition: true,
    hardwareAcceleration: true, skipIntroSeconds: 0, autoplayNext: true, skipIntroOutro: !!skipIntroOutro,
    playPreRollIntro: !!playPreRollIntro,
    downloadDir: '/tmp/cinelab-downloads', language: 'en', reduceMotion: false,
    subtitleSize: 100, subtitleColor: '#FFFFFF', jsdelivrProxy: false, checkUpdatesOnLaunch: !!checkUpdatesOnLaunch,
    secretSet: secretSet || {},
  };
  const homeItem = (n) => ({
    name: `Item ${n}`, url: `https://example.com/item-${n}`, type: (n === 2 ? 'TvSeries' : (n === 3 ? 'Live' : 'Movie')),
    posterUrl: `https://img.example.com/${n}.jpg`, id: String(n),
  });
  const movieLoad = {
    name: 'Test Movie', url: 'https://example.com/movie', type: 'Movie',
    posterUrl: null, backgroundPosterUrl: null, year: 2024, duration: 120,
    plot: 'A test plot.', score: 8.1, tags: ['underdog', 'space'],
    actors: [{ name: 'Actor One', image: null }],
    recommendations: [homeItem(99)],
    kind: 'movie', dataUrl: 'https://play.example.com/master-data',
  };
  const seriesLoad = {
    name: 'Test Series', url: 'https://example.com/series', type: 'TvSeries',
    posterUrl: null, year: 2023, kind: 'tvseries',
    episodes: {
      None: [
        { data: 'ep-1-data', name: 'Pilot', season: 1, episode: 1 },
        { data: 'ep-2-data', name: 'Second', season: 1, episode: 2 },
      ],
    },
  };
  const calls = {
    focusApp: 0, loadLinks: 0, lastEpisode: null, load: 0, failLoads: false, recordArgs: [], openExternalUrls: [], updatesInstall: 0, skippedUpdate: null, transcodeUrlCalls: [], transcodeProbeCalls: 0, tmdbDiscover: [], loadsByProvider: {} };
  const updateHandlers = { available: null, ready: null };
  // Tests can override update state before boot() completes (see fake.api.updatesGetState).
  const healthState = { health: {}, lastWorking: {} };
  const libraryStore = new Map();
  const api = {
    appInfo: async () => ({
      version: '1.0.0-test', platform: 'linux', packaged: false,
      userData: '/tmp/cinelab-userdata', downloadDir: '/tmp/cinelab-downloads',
      electron: 'v45', chromium: 'c140', node: 'v22',
      bridge: { java: true, bridgePayload: true, running: true, port: 12345, lastError: null },
    }),
    openExternal: async (url) => { calls.openExternalUrls.push(url); },
    updatesInstall: async () => { calls.updatesInstall = (calls.updatesInstall || 0) + 1; return true; },
    updatesSkip: async (version) => { calls.skippedUpdate = version; return true; },
    updatesGetState: async () => updateState, // tests can seed pending update state to exercise the startup pull
    subtitlePickFile: async () => null, // tests override to simulate the file dialog
    openSubtitlesSearch: async () => ({ status: 'no-key' }),
    openSubtitlesDownload: async () => ({ status: 'error', message: 'not stubbed' }),
    showItemInFolder: async () => {},
    openPath: async () => '',
    pickDownloadDir: async () => '/tmp/cinelab-downloads',
    window: {
      minimize: async () => {}, toggleMaximize: async () => false, close: async () => {},
      isMaximized: async () => false, onMaximizedChanged: () => () => {},
      focusApp: async () => { calls.focusApp += 1; return true; },
    },
    settings: {
      get: async () => ({ ...settings }),
      set: async (patch) => Object.assign(settings, patch),
    },
    tmdb: {
      status: async () => ({ hasKey: true }),
      list: async ({ mediaType, section, page } = {}) => ({
        items: [
          { id: 101, mediaType: mediaType || 'movie', name: 'Explore Title', posterUrl: null, year: '2024', rating: 7.9, overview: '' },
        ],
        page: page || 1, totalPages: 1, totalResults: 1,
      }),
      genres: async ({ mediaType } = {}) => ({
        genres: mediaType === 'tv'
          ? [{ id: 10759, name: 'Action & Adventure' }, { id: 35, name: 'Comedy' }]
          : [{ id: 28, name: 'Action' }, { id: 35, name: 'Comedy' }],
      }),
      discover: async (params = {}) => {
        calls.tmdbDiscover.push(params);
        const mt = params.mediaType === 'tv' ? 'tv' : 'movie';
        return {
          items: [{ id: 901, mediaType: mt, name: `Discover ${mt === 'tv' ? 'TV' : 'Movie'} ${params.page || 1}`, posterUrl: null, year: params.year || '2026', rating: 8.2, overview: '' }],
          page: params.page || 1, totalPages: 2, totalResults: 2,
        };
      },
      search: async () => ({ items: [], page: 1, totalPages: 1, totalResults: 0 }),
      resolve: async () => null,
    },
    skip: {
      segments: async () => [],
    },
    trakt: {
      status: async () => ({ configured: false, signedIn: false, user: null }),
      signIn: async () => ({ userCode: 'TEST-CODE', verificationUrl: 'https://trakt.tv/activate', expiresIn: 600, interval: 5 }),
      signOut: async () => ({ configured: false, signedIn: false, user: null }),
      scrobble: async () => ({ scrobbled: false, reason: 'not-signed-in' }),
      onChanged: () => () => {},
    },
    repos: {
      list: async () => [],
      add: async () => ({}),
      remove: async () => ({}),
      setEnabled: async () => {},
      catalog: async () => [{ url: 'https://repo.example.com/repo.json', verified: true }],
      addAll: async () => ({ added: 1, skipped: 0, total: 1 }),
      availablePlugins: async () => [],
    },
    plugins: {
      list: async () => installedPlugins || [],
      install: async () => ({}),
      uninstall: async () => ({}),
      setEnabled: async () => {},
      update: async () => ({ updated: false }),
      updateAll: async () => (Array.isArray(pluginsUpdateAll) ? pluginsUpdateAll : []),
      applyToBridge: async () => ({ providers: [], failed: [] }),
      onInstallAllProgress: () => () => {},
      installMissing: async () => ({ total: 0, installed: 0, failed: [] }),
    },
    onExtensionsChanged: (cb) => { handlers.extChanged = cb; return () => {}; },
    onTranscodeFailed: (cb) => { handlers.transcodeFail = cb; return () => {}; },
    bridge: {
      status: async () => ({ running: true }),
      providers: async () => {
        if (deferProviders) {
          // The bridge JVM is still booting: hold the response until releaseProviders().
          if (!providerGate.promise) {
            providerGate.promise = new Promise((resolve, reject) => {
              providerGate.release = () => {
                providerGate.promise = null;
                providerGate.release = null;
                if (bridgeState.up) resolve(providerPayload());
                else reject(new Error('bridge not ready yet'));
              };
            });
          }
          return providerGate.promise;
        }
        if (!bridgeState.up) throw new Error('bridge not ready yet');
        return providerPayload();
      },
      home: async () => ({
        provider: 'FakeProvider', page: 1,
        lists: [
          {
            name: 'Trending', hasNext: false,
            rows: [
              { name: 'Trending', isHorizontalImages: false, items: [homeItem(1), homeItem(2), homeItem(3)] },
            ],
          },
        ],
      }),
      search: async (query, provider, page) => ({
        provider, query, page, hasNext: false, items: [homeItem(11), homeItem(12)],
      }),
      load: async (provider, url) => { calls.load += 1; (calls.loadsByProvider[provider] ??= []).push(url); if (!url.includes('series') && calls.failLoads) throw new Error('provider exploded'); return url.includes('series') ? seriesLoad : movieLoad; },
      loadLinks: async (provider, data, episode) => {
        calls.loadLinks += 1;
        calls.lastEpisode = episode;
        return {
          provider,
          links: links || [
            {
              source: 'TestHost', name: 'Test 720p', url: linkUrl || 'https://cdn.example.com/video.m3u8',
              referer: null, quality: 720, headers: {}, type: 'M3U8',
              isM3u8: true, isDash: false, audioTracks: [],
            },
          ],
          subtitles: [{ lang: 'en', url: 'https://cdn.example.com/subs.vtt', headers: {} }],
        };
      },
    },
    mediaUrl: async (url) => `http://127.0.0.1:9999/media?u=${encodeURIComponent(url)}`,
    onUpdateAvailable: (cb) => { updateHandlers.available = cb; return () => {}; },
    onUpdateReady: (cb) => { updateHandlers.ready = cb; return () => {}; },
    onUpdateError: (cb) => { updateHandlers.error = cb; return () => {}; },
    transcodeAvailable: async () => !!optsFfmpeg,
    transcodeProbe: async () => { calls.transcodeProbeCalls += 1; return probeResult; },
    transcodeUrl: async (url, headers, ssSec, opts) => {
      const audioIndex = opts && Number.isInteger(opts.audioIndex) ? opts.audioIndex : 0;
      const reEncodeVideo = !!(opts && opts.reEncodeVideo);
      calls.transcodeUrlCalls.push({ url, ss: ssSec || 0, audioIndex, reEncodeVideo });
      return `http://127.0.0.1:9999/transcode?u=${encodeURIComponent(url)}&ss=${Math.floor(ssSec || 0)}${audioIndex ? `&a=${audioIndex}` : ''}${reEncodeVideo ? '&venc=1' : ''}`;
    },
    library: {
      list: async () => [...libraryStore.values()],
      upsert: async (entry) => { libraryStore.set(entry.key, entry); return entry; },
      remove: async (key) => { libraryStore.delete(key); },
      clear: async () => { libraryStore.clear(); },
      setLists: async (key, lists) => {
        const e = libraryStore.get(key);
        if (!e) return null;
        if (Array.isArray(lists) && lists.length) e.lists = [...lists]; else delete e.lists;
        libraryStore.set(key, e);
        return { ...e };
      },
    },
    collections: (() => {
      const store = new Map();
      let seq = 0;
      return {
        __store: store,
        list: async () => [...store.values()],
        create: async (name) => {
          const clean = String(name || '').replace(/\s+/g, ' ').trim();
          if (!clean) return null;
          const lower = clean.toLowerCase();
          for (const c of store.values()) { if (c.name.toLowerCase() === lower) return c; }
          seq += 1;
          const rec = { id: `cl_test_${seq}_${Date.now().toString(36)}`, name: clean, createdAt: Date.now() };
          store.set(rec.id, rec);
          return rec;
        },
        rename: async (id, name) => {
          const rec = store.get(id);
          if (!rec) return null;
          const clean = String(name || '').replace(/\s+/g, ' ').trim();
          if (!clean) return null;
          const lower = clean.toLowerCase();
          for (const c of store.values()) { if (c.id !== id && c.name.toLowerCase() === lower) return null; }
          rec.name = clean;
          return rec;
        },
        remove: async (id) => {
          store.delete(id);
          for (const [key, e] of libraryStore) {
            if (Array.isArray(e.lists) && e.lists.includes(id)) {
              e.lists = e.lists.filter((x) => x !== id);
              if (!e.lists.length) delete e.lists;
              libraryStore.set(key, e);
            }
          }
          return { ok: true };
        },
      };
    })(),
    progress: (() => {
      const store = new Map(Object.entries(initialProgress || {}));
      return {
        get: async (key) => store.get(key) || null,
        set: async (key, positionMs, durationMs) => {
          const rec = { positionMs, durationMs, at: Date.now() };
          store.set(key, rec);
          return { ...rec };
        },
        clear: async (key) => { store.delete(key); },
        list: async () => [...store.entries()].map(([key, v]) => ({ key, ...v })),
      };
    })(),
    history: (() => {
      let items = ['earlier search'];
      return {
        list: async () => [...items],
        add: async (q) => { const t = String(q || '').trim(); if (t && !items.includes(t)) items = [t, ...items]; return [...items]; },
        clear: async () => { items = []; },
        remove: async (q) => { items = items.filter((x) => x !== q); return [...items]; },
      };
    })(),
    sourceHealth: {
      getAll: async () => healthState,
      record: async (p) => { calls.recordArgs.push(p); return {}; },
      getLastWorking: async () => null,
      setLastWorking: async () => true,
    },
    downloads: (() => {
      const jobs = [];
      return {
        list: async () => jobs.map((j) => ({ ...j })),
        enqueue: async (job) => { const rec = { id: 'dl-' + (jobs.length + 1), status: 'downloading', name: job.name || 'd', url: job.url, progress: 0.4, receivedBytes: 400000000, totalBytes: 1000000000, filePath: '/tmp/dl.bin' }; jobs.push(rec); return { id: rec.id }; },
        cancel: async (id) => { const j = jobs.find((x) => x.id === id); if (j) j.status = 'cancelled'; return { ok: true }; },
        remove: async () => ({ ok: true }),
        retry: async () => ({ ok: true }),
        onUpdate: () => () => {},
        __getJobs: jobs,
      };
    })(),
    localMediaUrl: async () => 'http://127.0.0.1:1/local?p=fake&t=fake',
  };
  return {
    api, calls, homeItem, healthState, handlers, updateHandlers,
    setBridgeUp: (v) => { bridgeState.up = v; },
    releaseProviders: () => { if (providerGate.release) providerGate.release(); },
  };
}

async function flush(times = 30) {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/** Fake Document Picture-in-Picture: a detached same-realm document that records pagehide. */
function attachFakeDocumentPip(w) {
  const pipDoc = w.document.implementation.createHTMLDocument('pip');
  const listeners = {};
  const fakePip = {
    document: pipDoc,
    closed: false,
    addEventListener: (type, cb) => { (listeners[type] = listeners[type] || []).push(cb); },
    close() {
      if (this.closed) return;
      this.closed = true;
      (listeners.pagehide || []).forEach((cb) => cb());
    },
  };
  w.documentPictureInPicture = { requestWindow: async () => fakePip };
  return fakePip;
}

const unifyJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'lib', 'unify.js'), 'utf8');
const sourceHealthJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'lib', 'sourceHealth.js'), 'utf8');
const sourceFallbackJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'lib', 'sourceFallback.js'), 'utf8');
const prerollIntroJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'lib', 'prerollIntro.js'), 'utf8');

const createdWindows = [];
after(() => { for (const w of createdWindows) { try { w.close(); } catch { /* ignore */ } } });

async function boot(opts) {
  const storedScope = opts && opts.storedScope;
  const dom = new JSDOM(html, {
    url: 'http://localhost/#/home',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
  });
  const { window } = dom;
  createdWindows.push(window);
  if (storedScope !== undefined) {
    window.localStorage.setItem('cinelab.search.scope', JSON.stringify(storedScope));
  }
  // jsdom has no object-URL support; Electron/Chromium does. Shim the two calls the subtitle pipeline uses.
  if (typeof window.URL.createObjectURL !== 'function') {
    let blobId = 0;
    window.URL.createObjectURL = () => `blob:fake-${(blobId += 1)}`;
    window.URL.revokeObjectURL = () => {};
  }
  window.HTMLMediaElement.prototype.play = function play() { return Promise.resolve(); };
  window.HTMLMediaElement.prototype.pause = function pause() {};
  window.HTMLMediaElement.prototype.load = function load() {};
  const fake = makeFakeApi(opts);
  window.cinelab = fake.api;
  if (opts && typeof opts.prepareWindow === 'function') opts.prepareWindow(window);
  window.eval(unifyJs);
  window.eval(sourceHealthJs);
  window.eval(sourceFallbackJs);
  window.eval(prerollIntroJs);
  window.eval(appJs);
  await flush();
  return { dom, window, fake };
}

test('home renders provider rows and poster cards from the bridge', async () => {
  const { window } = await boot();
  const doc = window.document;
  assert.equal(doc.querySelector('#screen-home').hidden, false);
  assert.equal(doc.querySelector('#home-offline').hidden, true);
  const cards = doc.querySelectorAll('#home-body .poster-card');
  assert.ok(cards.length >= 3, `expected >=3 poster cards, got ${cards.length}`);
  assert.match(doc.querySelector('#bridge-text').textContent, /FakeProvider|provider/i);
  // Netflix redesign: featured hero banner renders from the first home item
  const hero = doc.querySelector('#home-hero');
  assert.equal(hero.hidden, false, 'hero is visible on home');
  assert.match(hero.textContent, /Featured tonight/i);
  assert.match(hero.textContent, /Item 1/);
});

test('search runs, renders results, and navigates to detail', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'test query';
  doc.querySelector('#search-go').click();
  await flush();
  const cards = doc.querySelectorAll('#search-results .poster-card');
  assert.equal(cards.length, 2);
  assert.match(doc.querySelector('#search-meta').textContent, /2 result/);
  cards[0].click();
  await flush();
  assert.match(window.location.hash, /#\/detail\/fakeprovider\//);
  assert.match(doc.querySelector('#screen-detail').textContent, /Test Movie/);
});

test('continue watching cards carry a remove button that clears progress', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/movie', provider: 'fakeprovider', url: 'https://example.com/movie', name: 'Test Movie', posterUrl: null, type: 'Movie', hidden: true });
  await fake.api.progress.set('fakeprovider:https://example.com/movie', 300000, 3600000);
  window.location.hash = '#/library';
  await flush();
  await flush();
  const cards = doc.querySelectorAll('#library-continue .continue-grid .poster-card');
  assert.equal(cards.length, 1, 'seeded title appears in Continue Watching');
  const removeBtn = cards[0].querySelector('.continue-remove');
  assert.ok(removeBtn, 'remove button present on the card');
  assert.equal(removeBtn.type, 'button');
  removeBtn.click();
  await flush();
  await flush();
  assert.equal(doc.querySelectorAll('#library-continue .poster-card').length, 0, 'card is removed');
  assert.equal(await fake.api.progress.get('fakeprovider:https://example.com/movie'), null, 'progress record cleared');
});

test('continue watching removal clears episode-keyed progress too', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/series', provider: 'fakeprovider', url: 'https://example.com/series', name: 'Test Series', posterUrl: null, type: 'TvSeries', hidden: true });
  await fake.api.progress.set('fakeprovider:https://example.com/series::1::2', 240000, 2400000);
  window.location.hash = '#/library';
  await flush();
  await flush();
  const cards = doc.querySelectorAll('#library-continue .continue-grid .poster-card');
  assert.equal(cards.length, 1, 'series appears via its episode progress');
  cards[0].querySelector('.continue-remove').click();
  await flush();
  await flush();
  assert.equal(await fake.api.progress.get('fakeprovider:https://example.com/series::1::2'), null, 'episode progress cleared with the title');
});

test('resolving stream toast carries a spinner and clears once links resolve', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const origLoadLinks = fake.api.bridge.loadLinks;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  fake.api.bridge.loadLinks = async (provider, data, episode) => {
    await gate;
    return origLoadLinks(provider, data, episode);
  };
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  const loading = doc.querySelector('#toast-root .toast-loading');
  assert.ok(loading, 'resolving toast shown while the bridge is pending');
  assert.ok(loading.querySelector('.spinner'), 'loading toast carries a spinner icon');
  assert.match(loading.textContent, /Resolving stream/);
  release();
  await flush();
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 350)); // dismiss timeout + remove
  assert.equal(doc.querySelector('#toast-root .toast-loading'), null, 'resolving toast cleared after resolution');
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'player opened');
});

test('downloads screen: tapping cancel flips the row to cancelled (pill + buttons)', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.downloads.enqueue({ url: 'https://cdn.example.com/huge.mkv', name: 'huge.mkv' });
  window.location.hash = '#/downloads';
  await flush();
  await flush();
  const row = doc.querySelector('.download-row');
  assert.ok(row, 'the enqueued job renders as a row');
  assert.equal(row.querySelector('.status-pill').textContent, 'downloading');
  const cancel = row.querySelector('button[title="Cancel download"]');
  assert.ok(cancel, 'an active row carries the cancel button');
  cancel.click();
  await flush();
  await flush();
  await flush();
  const pill = doc.querySelector('.download-row .status-pill');
  assert.equal(pill.textContent, 'cancelled', 'the pill flips to cancelled once cancel lands');
  assert.ok(doc.querySelector('button[title="Retry download"]'), 'retry becomes available after cancel');
});

test('downloads screen: an in-progress fMP4 remux offers Play, which opens the local player on the growing file', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.downloads.enqueue({ url: 'https://cdn.example.com/huge.mkv', name: 'huge remux.mp4' });
  // Mutate the fake job into an in-flight ffmpeg remux with a healthy prefix.
  const jobs = fake.api.downloads.__getJobs;
  jobs[0].ffmpeg = true;
  jobs[0].filePath = '/tmp/huge remux.mp4';
  jobs[0].receivedBytes = 5 * 1024 * 1024;
  jobs[0].status = 'downloading';
  window.location.hash = '#/downloads';
  await flush();
  await flush();
  const row = doc.querySelector('.download-row');
  assert.ok(row, 'the enqueued job renders as a row');
  const playBtn = [...row.querySelectorAll('button')].find((b) => b.title.startsWith('Play'));
  assert.ok(playBtn, 'in-progress remux row carries a Play button');
  playBtn.click();
  await flush();
  await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'player overlay opened for the local file');
  assert.equal(doc.querySelector('#player-title').textContent, 'huge remux.mp4');
  assert.equal(doc.querySelector('#pc-engine').textContent, 'Local file');
  assert.match(doc.querySelector('#player-video').src, /^http:\/\/127\.0\.0\.1:1\/local\?/, 'video plays the proxied local URL');
});

test('movie detail Play resolves links and opens the player overlay', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  assert.match(doc.querySelector('#screen-detail').textContent, /Test Movie/);
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playBtn, 'play button exists');
  playBtn.click();
  await flush();
  assert.equal(fake.calls.loadLinks, 1);
  assert.equal(doc.querySelector('#player-overlay').hidden, false);
  assert.equal(doc.querySelector('#pc-engine').textContent, 'native'); // jsdom has no media engines
  assert.equal(doc.querySelector('#player-title').textContent, 'Test Movie');
  assert.equal(doc.querySelector('#player-source-count').textContent, '1 source');
  // play-flow remembered the entry as a hidden resume marker, not a visible bookmark
  const played = (await fake.api.library.list()).find((e) => e.key === 'fakeprovider:https://example.com/movie');
  assert.ok(played, 'play flow wrote a resume marker');
  assert.equal(played.hidden, true, 'auto-played entries hide from bookmarks');
  // subtitles are listed in the source panel; clicking one attaches a track
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const subBtn = doc.querySelector('#player-subs-list .source-item');
  assert.ok(subBtn, 'subtitle listed in panel');
  subBtn.click();
  await flush();
  assert.ok(doc.querySelectorAll('#player-video track').length >= 1);
});

test('source list escapes extension-supplied quality strings (no HTML injection)', async () => {
  const { window, fake } = await boot({
    links: [{
      source: 'TestHost', name: 'Test host', url: 'https://cdn.example.com/video.m3u8',
      referer: null, quality: '720<img src=x onerror=window.__pwned=1>', headers: {}, type: 'M3U8',
      isM3u8: true, isDash: false, audioTracks: [],
    }],
  });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playBtn, 'play button exists');
  playBtn.click();
  await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const panel = doc.querySelector('#player-sources-list');
  assert.ok(panel, 'sources panel exists');
  assert.equal(panel.querySelector('img'), null, 'no img element may be injected via quality');
  assert.equal(window.__pwned, undefined, 'no handler may fire');
  assert.match(panel.textContent, /720<img src=x onerror=window\.__pwned=1>/, 'quality text is rendered inertly');
});

test('unified results: two providers with the same title merge into one card with an N-sources chip, and filter chips narrow client-side', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  // make the single fake provider return the same title twice (as two "sources" would)
  const originalSearch = fake.api.bridge.search;
  fake.api.bridge.search = async (query, provider, page) => ({
    provider, query, page, hasNext: false,
    items: [
      { name: 'Moonrise Kingdom', url: 'https://example.com/moonrise-a', type: 'Movie', posterUrl: 'https://img.example.com/a.jpg', year: 2012 },
      { name: 'Moonrise Kingdom (2012)', url: 'https://example.com/moonrise-b', type: 'Movie', posterUrl: null, year: 2012 },
      { name: 'Moonrise Kingdom', url: 'https://example.com/moonrise-c', type: 'TvSeries', posterUrl: null, year: 2009 },
    ],
  });
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'moonrise';
  doc.querySelector('#search-go').click();
  await flush();
  let cards = doc.querySelectorAll('#search-results .poster-card');
  assert.equal(cards.length, 2, 'movie cluster merges (year-equal), series stays separate');
  const merged = [...cards].find((c) => c.textContent.includes('Moonrise Kingdom') && c.querySelector('.sources-chip'));
  assert.ok(merged, 'merged card carries an N-sources chip');
  assert.match(merged.querySelector('.sources-chip').textContent, /2 sources/);
  // Movies filter hides the series card
  const moviesChip = [...doc.querySelectorAll('#search-filters .filter-chip')].find((c) => c.getAttribute('data-filter') === 'movie');
  moviesChip.click();
  await flush();
  cards = doc.querySelectorAll('#search-results .poster-card');
  assert.equal(cards.length, 1);
  assert.match(doc.querySelector('#search-meta').textContent, /1 filtered out/);
  // Series filter empties the grid → filter empty state + Clear filters
  const seriesChip = [...doc.querySelectorAll('#search-filters .filter-chip')].find((c) => c.getAttribute('data-filter') === 'series');
  seriesChip.click();
  await flush();
  assert.equal(doc.querySelectorAll('#search-results .poster-card').length, 1, 'series-only view shows only the series card');
  assert.equal(moviesChip.getAttribute('aria-pressed'), 'false');
  assert.equal(seriesChip.getAttribute('aria-pressed'), 'true');
  // Series chip toggles off → back to both clusters, Clear filters hides
  seriesChip.click();
  await flush();
  assert.equal(doc.querySelectorAll('#search-results .poster-card').length, 2);
  assert.equal(doc.querySelector('#filter-clear').hidden, true, 'clear button hides once no filter is set');
  // Set the movie filter again and clear it with the Clear filters button
  moviesChip.click();
  await flush();
  const clearBtn = doc.querySelector('#filter-clear');
  assert.equal(clearBtn.hidden, false);
  clearBtn.click();
  await flush();
  assert.equal(doc.querySelectorAll('#search-results .poster-card').length, 2);
  assert.equal(doc.querySelector('#search-filters .filter-chip').getAttribute('aria-pressed'), 'false');
  fake.api.bridge.search = originalSearch;
});

test('filter chips row is hidden until a search runs', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  assert.equal(doc.querySelector('#search-filters').hidden, true);
  doc.querySelector('#search-input').value = 'q';
  doc.querySelector('#search-go').click();
  await flush();
  assert.equal(doc.querySelector('#search-filters').hidden, false);
});

test('grid keyboard arrows move focus between cards', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'test';
  doc.querySelector('#search-go').click();
  await flush();
  const cards = doc.querySelectorAll('#search-results .poster-card');
  cards[0].focus();
  const evt = new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true });
  cards[0].dispatchEvent(evt);
  assert.equal(doc.activeElement, cards[1]);
});

test('slash shortcut focuses search from outside fields, and does not fire while typing in the input', async () => {
  const { window } = await boot();
  const doc = window.document;
  const home = doc.querySelector('#screen-home');
  home.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true }));
  await flush();
  assert.equal(doc.activeElement, doc.querySelector('#search-input'));
  // Now inside the input: `/` must type a slash, not re-trigger anything
  const input = doc.querySelector('#search-input');
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: '/', bubbles: true }));
  assert.equal(doc.activeElement, input, 'focus stays in the input while typing /');
});

test('hero excludes NSFW items unless adult content is enabled, and My List uses the detail library key', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const originalHome = fake.api.bridge.home;
  fake.api.bridge.home = async (provider, page) => ({
    provider, page,
    lists: [{ name: 'Row', hasNext: false, rows: [{ name: 'Spotlight', isHorizontalImages: false, items: [
      { name: 'Family Friendly Title', url: 'https://example.com/ff', type: 'Movie', posterUrl: 'https://img.example.com/ff.jpg' },
      { name: 'Adult Secret Title', url: 'https://example.com/adult', type: 'NSFW', posterUrl: 'https://img.example.com/adult.jpg' },
    ] }] }],
  });
  // boot() already rendered home with the default fake — force a fresh sweep with the
  // override (Home now restores a 10-minute snapshot for plain navigation)
  doc.querySelector('#home-refresh').click();
  await flush();
  // default settings: NSFW out of the hero, family item in
  const heroText = () => doc.querySelector('#home-hero').textContent;
  assert.match(heroText(), /Family Friendly/);
  assert.doesNotMatch(heroText(), /Adult Secret/);
  // My List button writes the same key the detail screen uses (`<provider>:<url>`)
  const myListBtn = [...doc.querySelectorAll('#home-hero button')].find((b) => /My List|In library/.test(b.textContent));
  assert.ok(myListBtn, 'hero carries a My List button');
  assert.equal(myListBtn.textContent.trim(), 'My List');
  // enable adult content → hero may now include the NSFW pick
  await fake.api.settings.set({ showAdult: true });
  doc.querySelector('#home-refresh').click();
  await flush();
  assert.match(heroText(), /Family Friendly|Adult Secret/);
  // My List toggle actually flips the fake library through the detail key shape
  const before = doc.querySelectorAll('#library-bookmarks .poster-card').length;
  myListBtn.click();
  await flush();
  window.location.hash = '#/library';
  await flush();
  const after = doc.querySelectorAll('#library-bookmarks .poster-card').length;
  assert.notEqual(after, before, 'library bookmarks change after My List toggle');
  fake.api.bridge.home = originalHome;
});

test('settings shows the Android backup import row and the summary modal after a successful import', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.backup = {
    import: async () => ({
      ok: true, fileName: 'CS3_Backup_2026.txt',
      library: 2, libraryUpdated: 1, history: 3, progress: 1,
      unresolvableProgress: 0, unknownKeys: 5, nonStringDatastoreKeys: 2,
      sensitiveSkipped: 1, settingsKeysIgnored: 4, parseErrors: 0,
    }),
  };
  window.location.hash = '#/settings';
  await flush();
  const importBtn = [...doc.querySelectorAll('#screen-settings button')].find((b) => /Import from backup/.test(b.textContent));
  assert.ok(importBtn, 'settings screen carries the backup import button');
  importBtn.click();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false);
  assert.match(modal.textContent, /Backup imported/);
  assert.match(modal.textContent, /CS3_Backup_2026.txt/);
  assert.match(modal.textContent, /Library entries added/);
  assert.match(modal.textContent, /Watch positions restored/);
  const done = [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Done');
  assert.ok(done);
  done.click();
  await flush();
  assert.equal(modal.hidden, true);
});

test('tv-series detail lists episodes and episode Play passes the episode number', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  const episodeButtons = doc.querySelectorAll('.episode-btn');
  assert.equal(episodeButtons.length, 2);
  episodeButtons[0].click();
  await flush();
  assert.equal(fake.calls.loadLinks, 1);
  assert.equal(fake.calls.lastEpisode, '1');
  assert.equal(doc.querySelector('#player-overlay').hidden, false);
  assert.match(doc.querySelector('#player-subtitle').textContent, /S01E01/);
});

test('extensions tab wiring switches panels without errors', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/extensions';
  await flush();
  const discoverTab = doc.querySelector('[data-tab="discover"]');
  discoverTab.click();
  await flush();
  assert.equal(doc.querySelector('#tab-discover').hidden, false);
  assert.equal(doc.querySelector('#tab-installed').hidden, true);
  assert.ok(doc.querySelectorAll('#catalog-chips .catalog-chip').length >= 1);
  const addAllBtn = doc.querySelector('#catalog-add-all');
  assert.ok(addAllBtn, 'Add all button renders');
  assert.match(addAllBtn.textContent, /Add all \(1\)/);
  await addAllBtn.onclick();
  await flush();
  assert.equal(addAllBtn.disabled, false);
  const reposTab = doc.querySelector('[data-tab="repos"]');
  reposTab.click();
  await flush();
  assert.equal(doc.querySelector('#tab-repos').hidden, false);
});

test('explore renders TMDB rows and cards route to search', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/explore';
  await flush();
  assert.equal(doc.querySelector('#screen-explore').hidden, false);
  assert.equal(doc.querySelector('#explore-key-prompt').hidden, true); // fake api has a key
  const cards = doc.querySelectorAll('#explore-grid .poster-card');
  assert.equal(cards.length, 1);
  assert.match(cards[0].textContent, /Explore Title/);
  cards[0].click();
  await flush();
  assert.match(window.location.hash, /#\/search/);
  assert.equal(doc.querySelector('#search-input').value, 'Explore Title');
});

test('explore prompts for a key when none is configured', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const realStatus = fake.api.tmdb.status;
  fake.api.tmdb.status = async () => ({ hasKey: false });
  window.location.hash = '#/explore';
  await flush();
  assert.equal(doc.querySelector('#explore-key-prompt').hidden, false);
  assert.equal(doc.querySelector('#explore-controls').hidden, true);
  assert.equal(doc.querySelectorAll('#explore-grid .poster-card').length, 0);
  fake.api.tmdb.status = realStatus;
});

test('continue watching surfaces episodic shows whose progress lives under <key>::<season>::<episode>', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const key = 'fakeprovider:https://example.com/show';
  // what the play flow writes for a show: hidden resume marker + per-episode progress
  await fake.api.library.upsert({ key, provider: 'fakeprovider', url: 'https://example.com/show', name: 'Some Show', type: 'tvseries', hidden: true });
  await fake.api.progress.set(`${key}::1::2`, 120000, 2400000);
  window.location.hash = '#/library';
  await flush();
  const block = doc.querySelector('#library-continue');
  assert.equal(block.hidden, false, 'continue watching row is visible for episode progress');
  assert.match(block.textContent, /Some Show/);
});

test('playing a manually bookmarked title does not downgrade it to hidden', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const key = 'fakeprovider:https://example.com/movie';
  await fake.api.library.upsert({ key, provider: 'fakeprovider', url: 'https://example.com/movie', name: 'Test Movie', type: 'Movie', hidden: false });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playBtn, 'play button exists');
  playBtn.click();
  await flush();
  const entry = (await fake.api.library.list()).find((e) => e.key === key);
  assert.equal(entry.hidden, false, 'manual bookmark stays visible after Play');
});

test('player panel lists every provider from the unified card and switches streams in place', async () => {
  const { window, fake } = await boot({ withSecondProvider: true });
  const doc = window.document;
  const originalSearch = fake.api.bridge.search;
  fake.api.bridge.search = async (query, provider) => ({
    provider, query, page: 1, hasNext: false,
    items: [{ name: 'Moonrise Kingdom', url: `https://example.com/moonrise-${provider}`, type: 'Movie', posterUrl: null, year: 2012 }],
  });
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'moonrise';
  doc.querySelector('#search-go').click();
  await flush();
  doc.querySelector('#search-results .poster-card').click();
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playBtn, 'play button exists');
  playBtn.click();
  await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false);
  assert.equal(fake.calls.loadLinks, 1, 'one link resolution from detail');
  const chip = doc.querySelector('#player-source-count');
  assert.equal(chip.textContent, '2 sources', 'chip matches the search-card source count');
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const providerButtons = [...doc.querySelectorAll('#player-providers-list .source-item')];
  assert.equal(providerButtons.length, 2, 'both providers are listed');
  const target = providerButtons.find((b) => !b.disabled);
  assert.ok(target, 'the sibling provider is selectable');
  target.click();
  await flush();
  await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'stays in the player');
  assert.equal(fake.calls.loadLinks, 2, 'links re-resolved on the sibling provider');
  fake.api.bridge.search = originalSearch;
});

test('subtitle converter turns SRT into WebVTT and strips ASS override tags', async () => {
  const { window } = await boot();
  const { toWebVtt } = window.CinelabSubtitle;
  const srt = '1\n00:00:01,500 --> 00:00:04,000\nHello, world.\n\n2\n00:00:05,000 --> 00:00:07,250\nSecond line\nspanning\n';
  const vtt = toWebVtt(srt);
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:01\.500 --> 00:00:04\.000/);
  assert.match(vtt, /Hello, world\./);
  assert.match(vtt, /Second line\nspanning/);
  const ass = '[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.50,0:00:05.75,Default,,0,0,0,,{\\an8}Hi there, world\\Nline two\n';
  const assVtt = toWebVtt(ass);
  assert.match(assVtt, /^WEBVTT/);
  assert.match(assVtt, /00:00:02\.500 --> 00:00:05\.750/);
  assert.match(assVtt, /Hi there, world\nline two/);
  assert.doesNotMatch(assVtt, /\{/);
  assert.equal(toWebVtt(''), null);
});

test('player opens the stream in the external player on demand', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  assert.ok(playButtons.length, 'a Play button exists on the detail screen');
  playButtons[0].click();
  await flush();
  await flush();
  const overlay = doc.querySelector('#player-overlay');
  assert.equal(overlay.hidden, false, 'player overlay is open');
  const banner = doc.querySelector('#silence-banner');
  assert.ok(banner, 'silence banner element exists');
  assert.equal(banner.hidden, true, 'banner starts hidden');
  const ext = doc.querySelector('#pc-external');
  assert.ok(ext, 'external-player button exists');
  ext.click();
  assert.deepEqual(fake.calls.openExternalUrls, ['https://cdn.example.com/video.m3u8']);
});

test('update:ready during the open download prompt transitions it in place — no click-through, no duplicate', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  assert.equal(typeof fake.updateHandlers.available, 'function');
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
  await flush();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'download prompt is shown');
  assert.match(root.textContent, /Update available/);
  assert.ok(root.querySelector('.update-dl-progress'), 'live progress bar is shown while downloading');
  for (let i = 0; i < 6 && !fake.updateHandlers.ready; i += 1) await flush();
  fake.updateHandlers.ready({ version: '1.0.99', url: 'https://example.com/release', canSelfUpdate: true, current: '1.0.0-test' });
  await flush();
  await flush();
  await flush();
  assert.equal(root.hidden, false, 'the SAME modal stays open — it is not replaced or stacked');
  assert.match(root.textContent, /Update ready to install/, 'the download prompt changed into the ready prompt');
  assert.match(root.textContent, /1\.0\.99/);
  assert.doesNotMatch(root.textContent, /Downloading update/);
  assert.equal(root.querySelector('.update-dl-progress'), null, 'the progress bar is gone');
  const restart = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Restart now');
  assert.ok(restart, 'Restart now is offered');
  restart.click();
  await flush();
  assert.equal(fake.calls.updatesInstall, 1, 'Restart now routes to updates:install');
});

test('update:ready for a version other than the open download prompt stays queued behind it', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
  await flush();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false);
  fake.updateHandlers.ready({ version: '9.9.9', url: 'https://example.com/other', canSelfUpdate: true, current: '1.0.0-test' });
  await flush();
  await flush();
  assert.match(root.textContent, /Update available/, 'the open dialog is not clobbered by an unrelated ready event');
  assert.doesNotMatch(root.textContent, /9\.9\.9/);
  const got = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Got it');
  assert.ok(got, 'the download prompt keeps its own actions');
  got.click();
  for (let i = 0; i < 10; i += 1) await flush();
  assert.equal(root.hidden, false, 'the queued ready prompt surfaces once the dialog closes');
  assert.match(root.textContent, /9\.9\.9/);
  assert.match(root.textContent, /Update ready to install/);
});

test('update:ready prompts in-app; Restart now routes to updates:install', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 6 && !fake.updateHandlers.ready; i += 1) await flush();
  assert.equal(typeof fake.updateHandlers.ready, 'function', 'renderer subscribed to update events');
  fake.updateHandlers.ready({ version: '1.0.99', url: 'https://example.com/release', canSelfUpdate: true, current: '1.0.0-test' });
  await flush();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'update prompt is shown');
  assert.match(root.textContent, /1\.0\.99/);
  assert.match(root.textContent, /Restart now/);
  const restart = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Restart now');
  restart.click();
  await flush();
  assert.equal(fake.calls.updatesInstall, 1);
});

test('update:ready on a non-self-updating platform offers Download and Skip', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 6 && !fake.updateHandlers.ready; i += 1) await flush();
  fake.updateHandlers.ready({ version: '1.0.99', url: 'https://example.com/release', canSelfUpdate: false, current: '1.0.0-test' });
  await flush();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false);
  const skip = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Skip this version');
  assert.ok(skip, 'fallback prompt offers Skip this version');
  skip.click();
  await flush();
  assert.equal(fake.calls.skippedUpdate, '1.0.99');
});

test('pickPlaybackMode: MKV or non-AAC audio routes to the transcoder, clean HLS stays legacy', async () => {
  const { window } = await boot();
  const pick = window.CinelabTranscode && window.CinelabTranscode.pickPlaybackMode;
  assert.equal(typeof pick, 'function');
  assert.equal(pick('https://cdn.example.com/movie.mkv', { audioCodec: 'aac' }), 'transcode', 'MKV container needs the transcoder');
  assert.equal(pick('https://cdn.example.com/movie.mkv', null), 'transcode', 'MKV needs the transcoder even without a probe');
  assert.equal(pick('https://cdn.example.com/v/master.m3u8', { audioCodec: 'ac3' }), 'transcode', 'AC3 audio needs the transcoder');
  assert.equal(pick('https://cdn.example.com/v/master.m3u8', { audioCodec: 'eac3' }), 'transcode', 'E-AC3 audio needs the transcoder');
  assert.equal(pick('https://cdn.example.com/v/master.m3u8', { audioCodec: 'dts' }), 'transcode', 'DTS audio needs the transcoder');
  assert.equal(pick('https://cdn.example.com/v/master.m3u8', { audioCodec: 'aac' }), 'legacy', 'AAC HLS plays natively');
  assert.equal(pick('https://cdn.example.com/movie.mp4', null), 'legacy', 'MP4 without probe stays legacy');
});

test('a container Chromium cannot demux reaches the player through /transcode', async () => {
  // HLS/DASH are no longer probed before Play (probe budget applies to non-adaptive
  // sources) — a .mkv link is what selects the transcoder up front now.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const video = doc.querySelector('#player-video');
  assert.match(video.getAttribute('src') || '', /\/transcode\?u=/, 'stream goes through the transcoder');
  assert.match(video.getAttribute('src') || '', /ss=0/);
  assert.equal(fake.calls.transcodeUrlCalls.length, 1);
  assert.equal(fake.calls.transcodeUrlCalls[0].ss, 0);
  assert.equal(doc.querySelector('#pc-engine').textContent, 'ffmpeg');
});

test('seek restarts arm a long non-fatal watchdog, never the 30 s source-hop', async () => {
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  // Spy on window.setTimeout to record every armed timer
  const armed = [];
  const realSetTimeout = window.setTimeout;
  const realClearTimeout = window.clearTimeout;
  let timerId = 0;
  const pending = new Map();
  window.setTimeout = (fn, ms, ...args) => {
    const id = ++timerId;
    pending.set(id, { fn, ms });
    armed.push(ms);
    return id;
  };
  window.clearTimeout = (id) => { pending.delete(id); };
  try {
    const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
    playButtons[0].click();
    await flush();
    await flush();
    await flush();
    const seek = doc.querySelector('#seek');
    seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
    seek.setPointerCapture = () => {};
    armed.length = 0;
    pending.clear();
    const ev = new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true });
    seek.dispatchEvent(ev);
    await flush();
    await flush();
    await flush();
    assert.ok(!armed.includes(30000), 'a seek restart must not arm the 30 s fatal watchdog');
    assert.ok(armed.includes(20000), 'a heads-up timer is armed instead');
    assert.equal(fake.calls.transcodeUrlCalls[fake.calls.transcodeUrlCalls.length - 1].ss, 3600, 'restart carries the seek offset');
  } finally {
    window.setTimeout = realSetTimeout;
    window.clearTimeout = realClearTimeout;
  }
});

test('progress bar click restarts the transcode at the clicked offset', async () => {
  // Seeking on the transcode path re-runs ffmpeg with -ss <clicked seconds>.
  // Regression: the bar never sent a restart (or sent 0) — clicking anywhere
  // sent the video back to the beginning.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  assert.equal(fake.calls.transcodeUrlCalls.length, 1);
  assert.equal(fake.calls.transcodeUrlCalls[0].ss, 0);
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  const ev = new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true });
  seek.dispatchEvent(ev);
  await flush();
  await flush();
  await flush();
  const calls = fake.calls.transcodeUrlCalls;
  assert.equal(calls.length, 2, 'the click issued its own transcode restart');
  assert.equal(calls[1].ss, 3600, 'click at half a 7200 s stream asks ffmpeg for ss=3600');
});

test('native-source seek routes through the ffmpeg restart (untrusted currentTime)', async () => {
  // currentTime is never trusted for seeks on this origin class (no-Range hosts silently
  // drop it; "seekable-looking" answers vary by host). The click must ALWAYS go through
  // the ffmpeg restart path, whatever the browser claims.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'aac', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/movie.mp4' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  assert.equal(doc.querySelector('#pc-engine').textContent, 'native', 'starts on the native engine');
  const video = doc.querySelector('#player-video');
  Object.defineProperty(video, 'duration', { configurable: true, value: 7200 });
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  seek.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true }));
  await flush();
  await flush();
  await flush();
  const calls = fake.calls.transcodeUrlCalls;
  assert.equal(calls.length, 1, 'the unseekable native seek issued its own transcode restart');
  assert.equal(calls[0].ss, 3600, 'click at half a 7200 s stream asks ffmpeg for ss=3600');
  assert.equal(doc.querySelector('#pc-engine').textContent, 'ffmpeg');
});

test('video error right after a seek re-attaches the SAME source, never provider-hops', async () => {
  // A <video> error inside 90 s of a seek restart used to fall into handleFatalPlayback:
  // close the player, hop every provider, and die with "failed on every source".
  // It must instead recover by re-attaching the same source at the clicked position once.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  seek.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true }));
  await flush();
  await flush();
  await flush();
  const callsBefore = fake.calls.transcodeUrlCalls.length;
  const video = doc.querySelector('#player-video');
  video.dispatchEvent(new window.Event('error'));
  await flush();
  await flush();
  await flush();
  await flush();
  const calls = fake.calls.transcodeUrlCalls;
  assert.ok(calls.length > callsBefore, 'the error recovery re-attached the source instead of provider-hopping');
  assert.equal(calls[calls.length - 1].ss, 3600, 'recovery resumes at the clicked position');
  assert.doesNotMatch($toastRootText(doc), /failed on every source/, 'no source-exhaustion toast for a seek error');
});

test('repeated video errors inside the seek window raise ONE seek-failed toast (no storm)', async () => {
  const { window } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  seek.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true }));
  await flush();
  await flush();
  await flush();
  const video = doc.querySelector('#player-video');
  for (let i = 0; i < 5; i += 1) video.dispatchEvent(new window.Event('error'));
  await flush();
  await flush();
  await flush();
  const occurrences = ($toastRootText(doc).match(/Seek failed on this source/g) || []).length;
  assert.equal(occurrences, 1, `the seek-failure toast must fire once per seek, got ${occurrences}`);
});

test('a seek failure surfaces the ffmpeg stderr tail in the toast (diagnosing dead transcodes)', async () => {
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  seek.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true }));
  await flush();
  await flush();
  await flush();
  fake.handlers.transcodeFail({ offset: 3600, tail: 'some ffmpeg banner\nError opening output files: boom — Invalid argument\n' });
  const video = doc.querySelector('#player-video');
  video.dispatchEvent(new window.Event('error'));
  await flush();
  await flush();
  await flush();
  assert.match($toastRootText(doc), /Invalid argument/, 'the ffmpeg reason reaches the user instead of a generic toast');
});

function $toastRootText(doc) {
  const root = doc.querySelector('#toast-root');
  return root ? root.textContent || '' : '';
}

test('m3u8 with uncertain audio starts natively — the probe never blocks Play', async () => {
  // Regression: every Play used to wait on a remote ffprobe (up to 20 s). Adaptive
  // sources are exempt — the silent-audio watchdog auto-restarts via the sidecar
  // if the audio turns out undecodable.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' } });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const video = doc.querySelector('#player-video');
  assert.match(video.getAttribute('src') || '', /\/media\?u=/, 'HLS plays through the native path');
  assert.doesNotMatch(video.getAttribute('src') || '', /\/transcode\?u=/);
  assert.equal(fake.calls.transcodeProbeCalls, 0, 'no remote ffprobe for adaptive streams');
});

test('HEVC video routes through the transcoder with a re-encode request', async () => {
  // HEVC/10-bit/MPEG-4 in an MP4 remux still plays as a black frame in Chromium —
  // the sidecar re-encodes to h264 when the probe says the video is undecodable.
  const probe = { durationSec: 3600, audioCodec: 'aac', videoCodec: 'hevc', audioStreams: [{ audioIndex: 0, codec: 'aac', language: 'eng', title: null }] };
  const { window, fake } = await boot({ ffmpeg: true, probe, linkUrl: 'https://cdn.example.com/movie.mp4' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const video = doc.querySelector('#player-video');
  assert.match(video.getAttribute('src') || '', /\/transcode\?u=/, 'HEVC goes through the sidecar even with AAC audio');
  assert.match(video.getAttribute('src') || '', /venc=1/, 're-encode flag rides on the transcode URL');
  assert.equal(fake.calls.transcodeUrlCalls.length, 1);
  assert.equal(fake.calls.transcodeUrlCalls[0].reEncodeVideo, true);
});

test('dual-audio stream shows the track picker and restarts with the second track', async () => {
  const probe = {
    durationSec: 3600, audioCodec: 'eac3', videoCodec: 'h264',
    audioStreams: [
      { audioIndex: 0, codec: 'eac3', language: 'hin', title: 'Hindi Dub' },
      { audioIndex: 1, codec: 'eac3', language: 'eng', title: null },
    ],
  };
  const { window, fake } = await boot({ ffmpeg: true, probe, linkUrl: 'https://cdn.example.com/movie.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  // Picker appears on the sidecar path with >1 audio stream, labelled with the current language
  const audioBtn = doc.querySelector('#pc-audio');
  assert.equal(audioBtn.hidden, false, 'audio picker visible in transcode mode');
  assert.equal(doc.querySelector('#pc-audio-mark').textContent, 'HIN');
  assert.equal(fake.calls.transcodeUrlCalls.length, 1);
  assert.equal(fake.calls.transcodeUrlCalls[0].audioIndex, 0);
  // Open the menu and pick English
  audioBtn.click();
  const menu = doc.querySelector('#pc-audio-menu');
  assert.equal(menu.hidden, false, 'menu opens');
  assert.equal(menu.querySelectorAll('.pc-audio-item').length, 2);
  assert.match(menu.textContent, /HIN—|Hindi Dub/);
  const engItem = [...menu.querySelectorAll('.pc-audio-item')].find((b) => /ENG/.test(b.textContent));
  assert.ok(engItem, 'English track listed');
  engItem.click();
  await flush();
  await flush();
  assert.equal(fake.calls.transcodeUrlCalls.length, 2, 'track switch restarts the transcode');
  assert.equal(fake.calls.transcodeUrlCalls[1].audioIndex, 1);
  const video = doc.querySelector('#player-video');
  assert.match(video.getAttribute('src') || '', /a=1/, 'second track selected via -map 0:a:1');
  assert.equal(doc.querySelector('#pc-audio-mark').textContent, 'ENG');
});

test('update:available opens the update modal instantly', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  assert.equal(typeof fake.updateHandlers.available, 'function');
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'an update modal pops up the moment an update is detected');
  assert.match(modal.textContent, /Update available/);
  assert.match(modal.textContent, /1\.0\.99/);
  // "Skip this version" persists the skip and closes
  const skip = [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Skip this version');
  assert.ok(skip, 'skip action offered');
  skip.click();
  await flush();
  assert.equal(fake.calls.skippedUpdate, '1.0.99');
  assert.equal(doc.querySelector('#modal-root').hidden, true);
});

test('startup pull: pending availability raises the modal without any event', async () => {
  const { window } = await boot({ updateState: { available: { version: '1.0.99' }, downloaded: null, current: '1.0.98', url: 'https://example.com/rel', canSelfUpdate: true } });
  const doc = window.document;
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'startup pull raises the update modal');
  assert.match(modal.textContent, /Update available/);
  assert.match(modal.textContent, /1\.0\.99/);
});

test('startup pull: fully downloaded update raises the ready-to-install modal', async () => {
  const { window } = await boot({ updateState: { available: { version: '1.0.99' }, downloaded: { version: '1.0.99' }, current: '1.0.98', url: 'https://example.com/rel', canSelfUpdate: true } });
  const doc = window.document;
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'startup pull raises the ready modal');
  assert.match(modal.textContent, /Update ready to install/);
  assert.match(modal.textContent, /1\.0\.99/);
});

test('Download all queues every episode after confirmation', async () => {
  // The fake provider's links are HLS; with ffmpeg present they queue as remux jobs.
  const { window, fake } = await boot({ ffmpeg: true });
  const doc = window.document;
  let enqueued = 0;
  const queuedJobs = [];
  const origEnqueue = fake.api.downloads.enqueue;
  fake.api.downloads.enqueue = async (job) => { enqueued += 1; queuedJobs.push(job); return origEnqueue(job); };
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  const btn = [...doc.querySelectorAll('#screen-detail button')].find((b) => b.textContent.trim() === 'Download all');
  assert.ok(btn, 'episodes section carries a Download all button');
  btn.click();
  await flush();
  const confirm = [...doc.querySelectorAll('#modal-root button')].find((b) => b.textContent.trim() === 'Download all');
  assert.ok(confirm, 'confirmation modal asks before queueing');
  confirm.click();
  await flush();
  await flush();
  await flush();
  await flush();
  assert.equal(enqueued, 2, 'both episodes were queued');
  assert.ok(queuedJobs.every((j) => j.ffmpeg === true), 'HLS episodes queue as ffmpeg remux jobs');
  assert.ok(queuedJobs.every((j) => /\.mp4$/i.test(j.name)), 'remux jobs carry an MP4 name');
});

test('library empty state and settings render', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/library';
  await flush();
  assert.equal(doc.querySelector('#library-empty').hidden, false);
  window.location.hash = '#/settings';
  await flush();
  assert.ok(doc.querySelectorAll('#settings-body .settings-card').length >= 4);
  assert.match(doc.querySelector('#settings-body').textContent, /Appearance/);
});

test('typing shows a history suggestion; clicking it runs the search', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  const input = doc.querySelector('#search-input');
  input.value = 'earlier';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 350));
  await flush();
  const list = doc.querySelector('#search-suggestions');
  assert.equal(list.hidden, false, 'suggestion list is visible');
  assert.match(list.textContent, /earlier search/);
  list.querySelector('.suggestion-row').click();
  await flush();
  assert.equal(input.value, 'earlier search');
  assert.match(doc.querySelector('#search-meta').textContent, /result/i);
  assert.equal(doc.querySelector('#search-suggestions').hidden, true, 'suggestions hide after submit');
});

test('search screen entry renders recent searches with per-item remove buttons', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  await flush();
  const wrap = doc.querySelector('#search-history');
  assert.equal(wrap.hidden, false, 'recent searches are visible on entry');
  const chip = [...wrap.querySelectorAll('.history-chip')].find((c) => /earlier search/.test(c.textContent));
  assert.ok(chip, 'the fake history item rendered as a chip');
  const remove = chip.querySelector('button[title="Remove from history"]');
  assert.ok(remove, 'each chip carries a remove button');
  remove.click();
  await flush();
  await flush();
  assert.ok(!/earlier search/.test(wrap.textContent), 'clicking × removes the entry');
});

test('clear recent searches empties the list; Undo restores it', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  await flush();
  const wrap = doc.querySelector('#search-history');
  const clearAll = wrap.querySelector('.history-clear-all');
  assert.ok(clearAll, 'a Clear recent searches action is offered');
  clearAll.click();
  await flush();
  await flush();
  assert.equal(wrap.querySelectorAll('.history-chip').length, 0, 'the list is emptied');
  const undo = [...doc.querySelectorAll('#toast-root button')].find((b) => /undo/i.test(b.textContent));
  assert.ok(undo, 'an Undo action is offered after clearing');
  undo.click();
  await flush();
  await flush();
  assert.ok([...wrap.querySelectorAll('.history-chip')].some((c) => /earlier search/.test(c.textContent)), 'Undo restores the entries');
});

test('query with no matches falls back to recent searches', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  const input = doc.querySelector('#search-input');
  input.value = 'zzzqqq';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 350));
  await flush();
  const list = doc.querySelector('#search-suggestions');
  assert.equal(list.hidden, false, 'recent-searches fallback is visible');
  assert.match(list.textContent, /earlier search/);
});

test('detail load failure (no other source) shows exhaustion UI with Choose source', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.calls.failLoads = true;
  fake.calls.recordArgs.length = 0;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const screen = doc.querySelector('#screen-detail');
  assert.match(screen.textContent, /load this title/);
  const choose = [...screen.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Choose source');
  assert.ok(choose, 'exhaustion screen must offer a Choose source button');
  assert.ok(fake.calls.recordArgs.some((r) => r && r.ok === false), 'failure must be recorded in health stats');
  // The picker opens from the exhaustion screen
  choose.click();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false);
  assert.match(modal.textContent, /fakeprovider/i); // providerDisplayName() shows the readable name
});

test('source picker lists the provider with health dot, stats and Best source tag', async () => {
  const { window, fake } = await boot();
  fake.healthState.health = { fakeprovider: { successes: 12, failures: 0, totalLoadMs: 12000 } };
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const srcBtn = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Source'));
  assert.ok(srcBtn, 'detail screen must carry a Source button');
  srcBtn.click();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false);
  const rows = modal.querySelectorAll('.source-picker-row');
  assert.equal(rows.length, 1);
  assert.match(modal.textContent, /Best source/);
  assert.match(modal.textContent, /93% success/);
  assert.match(modal.textContent, /1\.0s avg/);
  assert.ok(modal.querySelector('.health-dot.green'), 'healthy provider gets a green dot');
  const loads = fake.calls.load;
  rows[0].click();
  await flush();
  assert.equal(fake.calls.load > loads, true, 'picking a source reloads the detail');
});
test('fatal playback error resumes at the captured position on the fallback source', async () => {
  const { window, fake } = await boot({ withSecondProvider: true });
  const doc = window.document;
  const originalSearch = fake.api.bridge.search;
  const originalLoad = fake.api.bridge.load;
  // two providers, same title — the search merge produces a two-source card
  fake.api.bridge.search = async (query, provider, page) => ({
    provider, query, page, hasNext: false,
    items: provider === 'fakeprovider'
      ? [{ name: 'Moonrise Kingdom', url: 'https://example.com/moonrise-a', type: 'Movie', posterUrl: null, year: 2012 }]
      : [{ name: 'Moonrise Kingdom (2012)', url: 'https://example.com/moonrise-b', type: 'Movie', posterUrl: null, year: 2012 }],
  });
  fake.api.bridge.load = async (provider, url) => ({
    name: 'Moonrise Kingdom', url, type: 'Movie', posterUrl: null, backgroundPosterUrl: null,
    year: 2012, kind: 'movie', dataUrl: `https://play.example.com/data-for-${provider}`,
  });
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'moonrise';
  doc.querySelector('#search-go').click();
  await flush();
  const merged = [...doc.querySelectorAll('#search-results .poster-card')].find((c) => c.querySelector('.sources-chip'));
  assert.ok(merged, 'merged card rendered');
  merged.click();
  await flush();
  const playButton = () => [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playButton().click();
  await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false);
  const video = doc.querySelector('#player-video');
  video.currentTime = 95; // ~1m35s into the film
  // fatal engine failure — jsdom has no Hls/dash.js, so the native path fires
  video.dispatchEvent(new window.Event('error'));
  await flush();
  // the player stays open and redirects in place to the better/working source,
  // resuming at the captured position — no trip back to the detail screen
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'player stays open during the in-player redirect');
  assert.equal(fake.calls.loadLinks, 2, 'links re-resolved on the fallback provider');
  video.dispatchEvent(new window.Event('loadedmetadata'));
  assert.equal(Math.round(video.currentTime), 95, 'resumed at the captured fatal-error position, not at 0');
  fake.api.bridge.search = originalSearch;
  fake.api.bridge.load = originalLoad;
});

test('search scope chips appear once the bridge becomes available after boot', async () => {
  // Regression: providers can load after the search screen is first built
  // (bridge JVM slow to start, extensions installed later). The scope bar
  // must not stay empty for the rest of the session.
  const { window, fake } = await boot({ failInitialProviders: true });
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  assert.equal(doc.querySelectorAll('#search-scope .chip').length, 0, 'no chips while the bridge is down');
  assert.match(doc.querySelector('#search-scope').textContent, /bridge is offline/i);
  // The bridge comes up later (what the extensions-changed listener triggers)
  fake.setBridgeUp(true);
  fake.handlers.extChanged('installed');
  await flush();
  const chips = doc.querySelectorAll('#search-scope .chip');
  assert.equal(chips.length, 2, 'All providers + the one fake provider');
  assert.match(doc.querySelector('#search-scope').textContent, /FakeProvider/);
  assert.match(chips[0].className, /on/, 'defaults to all providers on');
  // A search now targets the provider instead of reporting "No providers selected"
  doc.querySelector('#search-input').value = 'test query';
  doc.querySelector('#search-go').click();
  await flush();
  assert.equal(doc.querySelectorAll('#search-results .poster-card').length, 2);
  assert.match(doc.querySelector('#search-meta').textContent, /2 result/);
});

test('stale stored search scope resets to all providers on', async () => {
  // Regression: cinelab.search.scope from a previous install/renamed provider
  // used to stick forever, leaving zero eligible providers and an empty bar.
  const { window } = await boot({ storedScope: ['definitely-not-a-provider'] });
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  const chips = [...doc.querySelectorAll('#search-scope .chip')];
  assert.equal(chips.length, 2);
  assert.ok(chips.every((c) => /on/.test(c.className)), 'all chips on after stale-scope reset');
  doc.querySelector('#search-input').value = 'test query';
  doc.querySelector('#search-go').click();
  await flush();
  assert.equal(doc.querySelectorAll('#search-results .poster-card').length, 2);
  // The persisted scope is rewritten to something truthful
  const stored = JSON.parse(window.localStorage.getItem('cinelab.search.scope') || 'null');
  assert.deepEqual(stored, ['fakeprovider'], 'stale names dropped, truthy names kept');
});

test('explicit empty stored scope keeps providers off and says so', async () => {
  const { window } = await boot({ storedScope: [] });
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  const chips = [...doc.querySelectorAll('#search-scope .chip')];
  assert.equal(chips.length, 2);
  assert.ok(chips.every((c) => !/on/.test(c.className)), 'user turned everything off — respected');
  doc.querySelector('#search-input').value = 'test query';
  doc.querySelector('#search-go').click();
  await flush();
  assert.match(doc.querySelector('#search-meta').textContent, /No providers selected/);
});

test('home paints a loading state during a slow bridge boot, never a blank page', async () => {
  // Regression: opening the app used to leave the Home screen blank until the
  // user pressed Refresh — init() blocked on the bridge booting before it ever
  // rendered the route. The loading state must paint immediately instead.
  const { window, fake } = await boot({ deferProviders: true });
  const doc = window.document;
  assert.equal(doc.querySelector('#screen-home').hidden, false, 'home visible at first paint');
  assert.ok(doc.querySelector('#home-body .home-loading'), 'loading state painted before the bridge answered');
  assert.equal(doc.querySelector('#home-offline').hidden, true, 'no offline banner while merely starting');
  assert.ok(!doc.querySelector('#home-body').textContent.trim() === false, 'home body is not empty');
  // The bridge JVM finishes booting and its provider list is released
  fake.releaseProviders();
  await flush(150); // full Home sweep
  assert.equal(doc.querySelector('#home-body .home-loading'), null, 'loading node replaced by rows');
  assert.ok(doc.querySelectorAll('#home-body .poster-card').length >= 3, 'provider rows appear without a manual refresh');
});

test('zero providers with an enabled extension shows a starting state, not the install empty state', async () => {
  // Regression: when the bridge answered before the startup reload finished,
  // Home showed "No extensions loaded yet" (or looked blank) instead of an
  // honest "your extensions are starting" state.
  const enabled = [{ id: 'p1', name: 'FakeExt', internalName: 'fakeprovider', enabled: true, filePath: '/tmp/fakeext.cs3' }];
  const { window } = await boot({ emptyProviders: true, installedPlugins: enabled });
  const doc = window.document;
  assert.equal(doc.querySelector('#home-empty').hidden, true, 'install empty state hidden while extensions start');
  assert.match(doc.querySelector('#home-body').textContent, /starting/i);
  assert.equal(doc.querySelector('#home-offline').hidden, true);
});

test('zero providers with no installed extensions shows the install empty state', async () => {
  const { window } = await boot({ emptyProviders: true });
  const doc = window.document;
  assert.equal(doc.querySelector('#home-empty').hidden, false);
});

test('bridge-ready after boot fills in the provider list and Home without navigation', async () => {
  // Regression: the startup bridge reload finishes long after the renderer has
  // drawn, but nothing told the renderer — it sat on "Bridge · 0 providers".
  const { window, fake } = await boot({ failInitialProviders: true });
  const doc = window.document;
  window.location.hash = '#/home';
  await flush();
  assert.match(doc.querySelector('#bridge-text').textContent, /offline/i);
  assert.doesNotMatch(doc.querySelector('#home-sub').textContent, /Latest from/);
  fake.setBridgeUp(true);
  fake.handlers.extChanged('bridge-ready');
  await flush(150); // the bridge-ready chain does two provider refreshes + a full Home sweep
  assert.match(doc.querySelector('#bridge-text').textContent, /1 provider/);
  assert.match(doc.querySelector('#home-sub').textContent, /Latest from 1 extension/);
});

test('play/pause icons toggle the hidden attribute during playback', async () => {
  // SVGElements do not reflect the HTMLElement .hidden property, so the icons
  // never actually switched — the play (resume) triangle stayed visible.
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'movie';
  doc.querySelector('#search-go').click();
  await flush();
  doc.querySelector('#search-results .poster-card').click();
  await flush();
  const playButton = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playButton, 'detail screen carries a Play button');
  playButton.click();
  await flush(60);
  const video = doc.querySelector('#player-video');
  const play = doc.querySelector('#pc-play .ic-play');
  const pause = doc.querySelector('#pc-play .ic-pause');
  const state = () => [play.hasAttribute('hidden'), pause.hasAttribute('hidden')];
  assert.deepEqual(state(), [false, true], 'idle: resume icon visible, pause icon hidden');
  video.dispatchEvent(new window.Event('play'));
  assert.deepEqual(state(), [true, false], 'playing: pause icon visible, resume icon hidden');
  video.dispatchEvent(new window.Event('pause'));
  assert.deepEqual(state(), [false, true], 'paused: resume icon visible again');
});

test('download quality picker: multiple direct links open the chooser; HLS excluded; pick queues that link', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const origEnqueue = fake.api.downloads.enqueue;
  let enqueued = null;
  fake.api.downloads.enqueue = async (job) => { enqueued = job; return origEnqueue(job); };
  fake.api.bridge.loadLinks = async (provider) => ({
    provider,
    links: [
      { source: 'HostA', name: 'Stream 1080p', url: 'https://cdn.example.com/1080.mp4', referer: null, quality: 1080, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
      { source: 'HostB', name: 'Stream 480p', url: 'https://cdn.example.com/480.mp4', referer: null, quality: 480, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
      { source: 'HostC', name: 'HLS master', url: 'https://cdn.example.com/master.m3u8', referer: null, quality: 2160, headers: {}, type: 'M3U8', isM3u8: true, isDash: false, audioTracks: [] },
    ],
    subtitles: [],
  });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const dlBtn = [...doc.querySelectorAll('button')].find((b) => b.title === 'Download a stream');
  assert.ok(dlBtn, 'detail screen carries a Download button');
  dlBtn.click();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'picker opens when more than one direct link exists');
  assert.match(modal.textContent, /Choose quality/);
  const rows = modal.querySelectorAll('.source-picker-row');
  assert.equal(rows.length, 2, 'the HLS link is excluded from the picker');
  assert.match(rows[0].textContent, /1080p/);
  rows[0].click();
  await flush();
  assert.equal(enqueued && enqueued.url, 'https://cdn.example.com/1080.mp4');
});

test('download quality picker: Escape dismisses without enqueuing anything', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  let enqueued = 0;
  const origEnqueue = fake.api.downloads.enqueue;
  fake.api.downloads.enqueue = async (job) => { enqueued += 1; return origEnqueue(job); };
  fake.api.bridge.loadLinks = async (provider) => ({
    provider,
    links: [
      { source: 'HostA', name: 'Stream 1080p', url: 'https://cdn.example.com/1080.mp4', referer: null, quality: 1080, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
      { source: 'HostB', name: 'Stream 480p', url: 'https://cdn.example.com/480.mp4', referer: null, quality: 480, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
    ],
    subtitles: [],
  });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const dlBtn = [...doc.querySelectorAll('button')].find((b) => b.title === 'Download a stream');
  assert.ok(dlBtn);
  dlBtn.click();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, false);
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'Escape closes the picker');
  assert.equal(enqueued, 0, 'no download was queued');
});

test('download quality picker: a single direct link skips the dialog and queues immediately', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const origEnqueue = fake.api.downloads.enqueue;
  let enqueued = null;
  fake.api.downloads.enqueue = async (job) => { enqueued = job; return origEnqueue(job); };
  fake.api.bridge.loadLinks = async (provider) => ({
    provider,
    links: [
      { source: 'HostA', name: 'Stream 720p', url: 'https://cdn.example.com/only.mp4', referer: null, quality: 720, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
    ],
    subtitles: [],
  });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const dlBtn = [...doc.querySelectorAll('button')].find((b) => b.title === 'Download a stream');
  dlBtn.click();
  await flush();
  // No picker dialog for a single candidate — the download starts immediately and the
  // progress prompt opens right where it was queued.
  assert.equal(enqueued && enqueued.url, 'https://cdn.example.com/only.mp4');
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'progress prompt opens instead of a picker');
  assert.match(root.textContent, /Downloading|Queued|download/i, 'progress prompt visible');
});

test('library collections: chips filter the bookmarks grid', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'p:a', provider: 'p', url: 'a', name: 'Alpha', posterUrl: null, type: 'Movie', hidden: false });
  await fake.api.library.upsert({ key: 'p:b', provider: 'p', url: 'b', name: 'Beta', posterUrl: null, type: 'Movie', hidden: false });
  const rec = await fake.api.collections.create('Marvel');
  await fake.api.library.setLists('p:a', [rec.id]);
  window.location.hash = '#/library';
  await flush();
  await flush();
  const chips = [...doc.querySelectorAll('#library-collections .collection-chip')];
  assert.deepEqual(chips.map((c) => c.textContent), ['All', 'Marvel', '+ New list']);
  let cards = [...doc.querySelectorAll('#library-bookmarks .poster-card')];
  assert.equal(cards.length, 2);
  const marvelChip = chips.find((c) => c.textContent === 'Marvel');
  marvelChip.click();
  await flush();
  await flush();
  cards = [...doc.querySelectorAll('#library-bookmarks .poster-card')];
  assert.equal(cards.length, 1);
  assert.match(doc.querySelector('#library-bookmarks').textContent, /Alpha/);
  assert.match(doc.querySelector('#library-bookmarks').textContent, /Marvel/);
  const allChip = [...doc.querySelectorAll('#library-collections .collection-chip')].find((c) => c.textContent === 'All');
  allChip.click();
  await flush();
  await flush();
  cards = [...doc.querySelectorAll('#library-bookmarks .poster-card')];
  assert.equal(cards.length, 2);
});

test('library collections: deleting the active list drops membership and resets the filter', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'p:a', provider: 'p', url: 'a', name: 'Alpha', posterUrl: null, type: 'Movie', hidden: false });
  const rec = await fake.api.collections.create('Marvel');
  await fake.api.library.setLists('p:a', [rec.id]);
  window.location.hash = '#/library';
  await flush();
  await flush();
  const marvelChip = [...doc.querySelectorAll('#library-collections .collection-chip')].find((c) => c.textContent === 'Marvel');
  marvelChip.click();
  await flush();
  await flush();
  const del = [...doc.querySelectorAll('#library-collections button')].find((b) => b.textContent.trim() === 'Delete list');
  assert.ok(del, 'manage row offers Delete list for the active collection');
  del.click();
  await flush();
  const confirm = [...doc.querySelectorAll('#modal-root button')].find((b) => b.textContent.trim() === 'Delete list');
  assert.ok(confirm, 'confirmation modal asks before deleting');
  confirm.click();
  await flush();
  await flush();
  assert.equal((await fake.api.collections.list()).length, 0, 'collection deleted');
  const entry = (await fake.api.library.list()).find((e) => e.key === 'p:a');
  assert.equal(entry.lists, undefined, 'membership stripped from the entry');
  const chips = [...doc.querySelectorAll('#library-collections .collection-chip')];
  assert.deepEqual(chips.map((c) => c.textContent), ['All', '+ New list']);
});

test('library collections: rename updates the chip label', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'p:a', provider: 'p', url: 'a', name: 'Alpha', posterUrl: null, type: 'Movie', hidden: false });
  const rec = await fake.api.collections.create('Marvel');
  await fake.api.library.setLists('p:a', [rec.id]);
  window.location.hash = '#/library';
  await flush();
  await flush();
  const marvelChip = [...doc.querySelectorAll('#library-collections .collection-chip')].find((c) => c.textContent === 'Marvel');
  marvelChip.click();
  await flush();
  await flush();
  const rename = [...doc.querySelectorAll('#library-collections button')].find((b) => b.textContent.trim() === 'Rename list');
  rename.click();
  await flush();
  const input = doc.querySelector('#modal-root .name-modal-input');
  assert.ok(input, 'rename modal carries a name field');
  input.value = 'MCU';
  const save = [...doc.querySelectorAll('#modal-root button')].find((b) => b.textContent.trim() === 'Rename');
  save.click();
  await flush();
  await flush();
  const chips = [...doc.querySelectorAll('#library-collections .collection-chip')];
  assert.ok(chips.some((c) => c.textContent === 'MCU'), 'renamed chip shown');
});

test('detail screen: Lists button adds an unbookmarked title to a new collection', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const listsBtn = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Lists');
  assert.ok(listsBtn, 'detail actions carry a Lists button');
  listsBtn.click();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, false);
  assert.match(doc.querySelector('#modal-root').textContent, /Add to lists/);
  // create the collection inline
  const input = doc.querySelector('#modal-root .lists-new-input');
  input.value = 'Marvel';
  const create = [...doc.querySelectorAll('#modal-root button')].find((b) => b.textContent.trim() === 'Create');
  create.click();
  await flush();
  await flush();
  const collections = await fake.api.collections.list();
  assert.equal(collections.length, 1);
  assert.equal(collections[0].name, 'Marvel');
  const entry = (await fake.api.library.list()).find((e) => e.provider === 'fakeprovider');
  assert.deepEqual(entry.lists, [collections[0].id], 'title tagged into the new list');
});

test('detail screen: Lists button toggles an existing collection membership off again', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const rec = await fake.api.collections.create('Marvel');
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const listsBtn = [...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Lists');
  listsBtn.click();
  await flush();
  const row = [...doc.querySelectorAll('#modal-root .source-picker-row')].find((r) => r.textContent.includes('Marvel'));
  assert.ok(row, 'collection row rendered');
  row.click(); // add
  await flush();
  await flush();
  let entry = (await fake.api.library.list()).find((e) => e.provider === 'fakeprovider');
  assert.deepEqual(entry.lists, [rec.id]);
  row.click(); // remove
  await flush();
  await flush();
  entry = (await fake.api.library.list()).find((e) => e.provider === 'fakeprovider');
  assert.equal(entry.lists, undefined, 'membership removed again');
});

test('player panel always offers external subtitle actions (file, URL, OpenSubtitles)', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  assert.equal(doc.querySelector('#player-subs-head').hidden, false, 'subtitles section is always visible');
  const labels = [...doc.querySelectorAll('#player-subs-list .source-item strong')].map((n) => n.textContent.trim());
  assert.ok(labels.includes('From file…'), 'file option present');
  assert.ok(labels.includes('From URL…'), 'URL option present');
  assert.ok(labels.includes('Search OpenSubtitles…'), 'OpenSubtitles option present');
  assert.ok(labels.includes('en'), 'provider subtitle still listed');
});

test('external subtitle from file attaches, lists with a remove button, and removes cleanly', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const srt = '1\n00:00:01,000 --> 00:00:04,000\nHello from a file\n';
  fake.api.subtitlePickFile = async () => ({ name: 'Movie.eng.srt', text: srt });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  assert.ok(fileBtn, 'file row rendered');
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.ok(doc.querySelectorAll('#player-video track').length >= 1, 'a track was attached for the file subtitle');
  const extRow = doc.querySelector('#player-subs-list .sub-external-row');
  assert.ok(extRow, 'external subtitle listed with its own row');
  assert.match(extRow.textContent, /Movie\.eng/);
  const remove = extRow.querySelector('.sub-remove');
  assert.ok(remove, 'remove button present');
  remove.click();
  await flush();
  await flush();
  assert.equal(doc.querySelectorAll('#player-video track').length, 0, 'file subtitle track removed');
  assert.equal(doc.querySelector('#player-subs-list .sub-external-row'), null, 'external row gone after removal');
});

test('OpenSubtitles: without an API key the modal points the user at Settings', async () => {
  const { window } = await boot(); // default fake settings carry no openSubtitlesApiKey
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const osBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /Search OpenSubtitles/.test(b.textContent));
  osBtn.click();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'modal opened');
  assert.match(modal.textContent, /API key/);
  const openSettings = [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Settings');
  assert.ok(openSettings, 'settings shortcut offered');
});

test('OpenSubtitles: search results download and attach the subtitle', async () => {
  const { window, fake } = await boot({ secretSet: { openSubtitlesApiKey: true } });
  const doc = window.document;
  const srt = '1\n00:00:01,000 --> 00:00:04,000\nHello from OpenSubtitles\n';
  fake.api.openSubtitlesSearch = async () => ({
    status: 'ok',
    total: 1,
    results: [{ id: 1, lang: 'en', release: 'Test.Movie.WEB', fileId: 42, fileName: 'test.srt', downloads: 1234, rating: 8, hearingImpaired: false, uploader: 'tester' }],
  });
  fake.api.openSubtitlesDownload = async ({ fileId }) => {
    assert.equal(fileId, 42);
    return { status: 'ok', fileName: 'test.srt', text: srt };
  };
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const osBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /Search OpenSubtitles/.test(b.textContent));
  osBtn.click();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'search modal opened');
  const searchBtn = [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Search');
  searchBtn.click();
  await flush();
  await flush();
  const row = modal.querySelector('.os-row');
  assert.ok(row, 'one result rendered');
  assert.match(row.textContent, /Test\.Movie\.WEB/);
  row.click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'modal closed after attach');
  assert.ok(doc.querySelectorAll('#player-video track').length >= 1, 'downloaded subtitle attached');
  const extRow = doc.querySelector('#player-subs-list .sub-external-row');
  assert.ok(extRow, 'downloaded subtitle listed as external');
  assert.match(extRow.textContent, /test/);
});

test('subtitle shift: VTT cues move with the -ss offset, straddlers clamp, pre-offset cues drop', async () => {
  const { window } = await boot();
  const shift = window.CinelabSubtitle.shiftVttCues;
  assert.equal(typeof shift, 'function', 'shiftVttCues is exposed for the pipeline');
  const vtt = [
    'WEBVTT',
    '',
    '00:00:10.000 --> 00:00:12.000',
    'Entirely before the offset — must be dropped',
    '',
    '00:59:59.500 --> 01:00:03.000',
    'Straddles the offset — start clamps to zero',
    '',
    '01:02:00.000 --> 01:02:05.000 align:start position:0%',
    'After the offset',
  ].join('\n');
  const shifted = shift(vtt, -3600000);
  assert.ok(shifted.startsWith('WEBVTT'), 'header block is preserved');
  assert.equal(shifted.includes('Entirely before'), false, 'cue wholly before the offset is dropped with its block');
  assert.match(shifted, /00:00:00\.000 --> 00:00:03\.000/, 'straddling cue clamps its start to zero and keeps its end');
  assert.match(shifted, /00:02:00\.000 --> 00:02:05\.000 align:start position:0%/, 'cue times shift and cue settings are preserved');
  const later = shift(vtt, 500);
  assert.match(later, /00:00:10\.500 --> 00:00:12\.500/, 'positive shift delays cues');
  assert.equal(shift(vtt, 0), vtt, 'zero shift returns the input untouched');
});

test('subtitles: switching episodes drops the previous episode’s subtitle', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.subtitlePickFile = async () => ({ name: 'Pilot.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHello\n' });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  const epButtons = doc.querySelectorAll('.episode-btn');
  epButtons[0].click();
  await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.ok(doc.querySelectorAll('#player-video track').length >= 1, 'subtitle attached on episode 1');
  // Start episode 2 from the detail screen behind the overlay — same entry point as the next-episode shortcut.
  [...doc.querySelectorAll('.episode-btn')][1].click();
  for (let i = 0; i < 6; i += 1) await flush();
  assert.equal(fake.calls.lastEpisode, '2', 'episode 2 resolution requested');
  assert.equal(doc.querySelectorAll('#player-video track').length, 0, 'episode 2 must not inherit episode 1’s subtitle');
});

test('subtitles: a transcode restart re-attaches the selection shifted by −ss (ffmpeg path)', async () => {
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  const vtt = 'WEBVTT\n\n00:00:05.000 --> 00:00:08.000\nLine\n';
  const fetchCalls = [];
  window.fetch = async (u) => { fetchCalls.push(String(u)); return { ok: true, body: null, text: async () => vtt }; };
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const enBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => {
    const s = b.querySelector('strong');
    return s && s.textContent.trim() === 'en';
  });
  assert.ok(enBtn, 'provider subtitle listed');
  enBtn.click();
  for (let i = 0; i < 6; i += 1) await flush();
  assert.equal(doc.querySelectorAll('#player-video track').length, 1, 'subtitle attached at offset 0');
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  seek.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true }));
  for (let i = 0; i < 8; i += 1) await flush();
  assert.equal(fake.calls.transcodeUrlCalls[1].ss, 3600, 'click issued the ffmpeg restart');
  const tracks = [...doc.querySelectorAll('#player-video track')];
  assert.equal(tracks.length, 1, 'the subtitle is re-attached after the restart');
  assert.ok(tracks[0].src.startsWith('blob:'), 'shifted cues must go through the blob path, not the raw .vtt fast path');
  assert.ok(fetchCalls.some((u) => u.includes('subs.vtt')), 'the .vtt is fetched to shift its cues');
});

test('subtitles: a slow stale URL attach cannot clobber a newer selection', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.bridge.loadLinks = async () => ({
    provider: 'fakeprovider',
    links: [{ source: 'TestHost', name: 'Test 720p', url: 'https://cdn.example.com/video.m3u8', referer: null, quality: 720, headers: {}, type: 'M3U8', isM3u8: true, isDash: false, audioTracks: [] }],
    subtitles: [
      { lang: 'slow', url: 'https://cdn.example.com/slow.srt', headers: {} }, // conversion path — parked on a deferred fetch
      { lang: 'fast', url: 'https://cdn.example.com/fast.vtt', headers: {} }, // fast path
    ],
  });
  let resolveSlow;
  window.fetch = () => new Promise((resolve) => { resolveSlow = resolve; });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const btnFor = (lang) => [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => {
    const s = b.querySelector('strong');
    return s && s.textContent.trim() === lang;
  });
  btnFor('slow').click(); // starts the conversion, parks on the deferred fetch
  btnFor('fast').click(); // a newer selection lands while slow is in flight
  await flush(); await flush();
  assert.equal(doc.querySelectorAll('#player-video track').length, 1, 'the fast subtitle attached');
  resolveSlow({ ok: true, body: null, text: async () => '1\n00:00:01,000 --> 00:00:02,000\nlate\n' });
  for (let i = 0; i < 8; i += 1) await flush();
  const tracks = [...doc.querySelectorAll('#player-video track')];
  assert.equal(tracks.length, 1, 'the stale attach must not add a track');
  assert.match(tracks[0].src, /fast\.vtt/, 'the newer selection remains attached');
});

test('subtitles: a stale failure after a newer selection clears nothing and notifies nobody', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.bridge.loadLinks = async () => ({
    provider: 'fakeprovider',
    links: [{ source: 'TestHost', name: 'Test 720p', url: 'https://cdn.example.com/video.m3u8', referer: null, quality: 720, headers: {}, type: 'M3U8', isM3u8: true, isDash: false, audioTracks: [] }],
    subtitles: [
      { lang: 'slow', url: 'https://cdn.example.com/slow.srt', headers: {} },
      { lang: 'fast', url: 'https://cdn.example.com/fast.vtt', headers: {} },
    ],
  });
  let rejectSlow;
  window.fetch = () => new Promise((_resolve, reject) => { rejectSlow = reject; });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const btnFor = (lang) => [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => {
    const s = b.querySelector('strong');
    return s && s.textContent.trim() === lang;
  });
  btnFor('slow').click();
  btnFor('fast').click();
  await flush(); await flush();
  rejectSlow(new Error('network reset'));
  for (let i = 0; i < 8; i += 1) await flush();
  const tracks = [...doc.querySelectorAll('#player-video track')];
  assert.equal(tracks.length, 1, 'the newer selection must survive the stale failure');
  assert.match(tracks[0].src, /fast\.vtt/);
  assert.equal(fake.calls.openExternalUrls.length, 0, 'a stale failure must not kick the user to an external viewer');
  assert.doesNotMatch($toastRootText(doc), /No in-app renderer/, 'a stale failure shows no error toast');
});

test('subtitles: success toast waits for the browser load event; failure toasts an error', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.subtitlePickFile = async () => ({ name: 'Sub.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHi\n' });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.doesNotMatch($toastRootText(doc), /Subtitle track added/, 'no success claim before the browser loads the track');
  const track = doc.querySelector('#player-video track');
  assert.ok(track, 'track attached');
  track.dispatchEvent(new window.Event('load'));
  assert.match($toastRootText(doc), /Subtitle track added/, 'success lands when the browser reports the track loaded');
});

test('subtitles: a track the browser cannot load raises an error, never a false success', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.subtitlePickFile = async () => ({ name: 'Sub.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHi\n' });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  const track = doc.querySelector('#player-video track');
  assert.ok(track, 'track attached');
  track.dispatchEvent(new window.Event('error'));
  const text = $toastRootText(doc);
  assert.match(text, /Couldn’t load that subtitle/, 'a browser-side track failure is surfaced');
  assert.doesNotMatch(text, /Subtitle track added/, 'a failed track never claims success');
  assert.equal(doc.querySelector('#player-sub-timing').hidden, true, 'the failed selection clears the timing control');
});

test('subtitles: timing nudge delays and advances cues with reset', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.subtitlePickFile = async () => ({ name: 'Sub.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHi\n' });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  const row = doc.querySelector('#player-sub-timing');
  assert.ok(row, 'timing row appears once a subtitle is attached');
  assert.equal(row.hidden, false, 'timing row visible while the subtitle is active');
  const value = doc.querySelector('#player-sub-timing-value');
  const btn = (delta) => [...row.querySelectorAll('.sub-timing-btn')].find((b) => b.dataset.delta === String(delta));
  btn('0.1').click(); await flush();
  btn('0.1').click(); await flush();
  btn('1').click(); await flush();
  assert.equal(value.textContent, '+1.2s');
  btn('-1').click(); await flush();
  assert.equal(value.textContent, '+0.2s');
  assert.equal(doc.querySelectorAll('#player-video track').length, 1, 're-attachment keeps exactly one track');
  row.querySelector('.sub-timing-reset').click(); await flush();
  assert.equal(value.textContent, '0.0s', 'reset returns to the unshifted file times');
  assert.equal(doc.querySelectorAll('#player-video track').length, 1);
});

test('ASS: the [Events] Format wins over the Styles one, whatever the field order', async () => {
  const { window } = await boot();
  const { assToVtt } = window.CinelabSubtitle;
  const ass = [
    '[Script Info]',
    'Title: demo',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, Bold, Italic',
    'Style: Default,Arial,20,&H00FFFFFF,0,0',
    '',
    '[Events]',
    'Format: Text, Layer, Start, End, Style', // events fields DELIBERATELY reordered vs the styles one
    'Dialogue: Hello world,0,0:00:01.00,0:00:04.50,Default',
    'Dialogue: Second line,0,0:00:06.00,0:00:08.00,Default',
    '',
  ].join('\n');
  const vtt = assToVtt(ass);
  assert.ok(vtt, 'cues are produced from the [Events] Format');
  assert.match(vtt, /00:00:01\.000 --> 00:00:04\.500/);
  assert.match(vtt, /Hello world/);
  assert.match(vtt, /00:00:06\.000 --> 00:00:08\.000/);
  assert.match(vtt, /Second line/);
  // No [Events] Format at all: the styles Format must NOT be used for events — falls back to classic ASS order.
  const legacy = '[Script Info]\nTitle: x\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,20\n\n[Events]\nDialogue: 0,0:00:02.00,0:00:05.25,Default,,0,0,0,,Legacy fallback line\n';
  const vtt2 = assToVtt(legacy);
  assert.ok(vtt2, 'legacy File without an events Format still yields cues (default ASS order)');
  assert.match(vtt2, /00:00:02\.000 --> 00:00:05\.250/);
  assert.match(vtt2, /Legacy fallback line/);
});

test('subtitles: overlapping re-attaches apply the newest offset, not the slowest finisher', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const vtt = 'WEBVTT\n\n00:00:05.000 --> 00:00:08.000\nLine\n';
  let fetchCalls = 0;
  let releaseSlow;
  const slowGate = new Promise((resolve) => { releaseSlow = resolve; });
  const blobs = [];
  const origCreate = window.URL.createObjectURL.bind(window.URL);
  window.URL.createObjectURL = (blob) => { blobs.push(blob); return origCreate(blob); };
  window.fetch = async () => {
    fetchCalls += 1;
    const call = fetchCalls;
    if (call === 1) {
      // gen-1 (+0.1s) finishes LAST — without the generation guard its stale cues would win
      await slowGate;
      return { ok: true, body: null, text: async () => vtt };
    }
    return { ok: true, body: null, text: async () => vtt };
  };
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const enBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => {
    const s = b.querySelector('strong');
    return s && s.textContent.trim() === 'en';
  });
  enBtn.click();
  for (let i = 0; i < 6; i += 1) await flush();
  const row = doc.querySelector('#player-sub-timing');
  const btn = (delta) => [...row.querySelectorAll('.sub-timing-btn')].find((b) => b.dataset.delta === String(delta));
  btn('0.1').click(); // gen 1 — its fetch is gated
  btn('1').click();   // gen 2 — completes first with +1.1s
  for (let i = 0; i < 6; i += 1) await flush();
  assert.equal(blobs.length, 1, 'the fast re-attach already produced its shifted blob');
  const earlyText = await blobs[0].text();
  assert.match(earlyText, /00:00:06\.100 --> 00:00:09\.100/, 'the fast re-attach applied the newest offset');
  releaseSlow(); // now let the stale request finish
  for (let i = 0; i < 6; i += 1) await flush();
  assert.equal(blobs.length, 1, 'the stale re-attach must not create a blob at all');
  const tracks = [...doc.querySelectorAll('#player-video track')];
  assert.equal(tracks.length, 1, 'still exactly one subtitle track');
  assert.equal(doc.querySelector('#player-sub-timing-value').textContent, '+1.1s');
});

test('subtitles: switching providers onto a provider without this episode drops the selection', async () => {
  const { window, fake } = await boot({ withSecondProvider: true });
  const doc = window.document;
  const seriesLoad2 = {
    name: 'Test Series', url: 'https://example.com/series-2', type: 'TvSeries',
    posterUrl: null, year: 2023, kind: 'tvseries',
    episodes: {
      None: [{ data: 'ep-2-data', name: 'Second', season: 1, episode: 2 }], // the sibling provider only has ep 2
    },
  };
  const origLoad = fake.api.bridge.load;
  fake.api.bridge.load = async (provider, url) => (provider === 'fakeprovider2' ? seriesLoad2 : origLoad(provider, url));
  fake.api.subtitlePickFile = async () => ({ name: 'Pilot.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHello\n' });
  const origSearch = fake.api.bridge.search;
  fake.api.bridge.search = async (query, provider) => ({
    provider, query, page: 1, hasNext: false,
    items: [{ name: 'Test Series', url: provider === 'fakeprovider2' ? 'https://example.com/series-2' : 'https://example.com/series-1', type: 'TvSeries', posterUrl: null, year: 2023 }],
  });
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'test series';
  doc.querySelector('#search-go').click();
  await flush();
  doc.querySelector('#search-results .poster-card').click();
  await flush();
  const epButtons = doc.querySelectorAll('.episode-btn');
  assert.ok(epButtons.length >= 1, 'episode list renders for the search-opened series');
  epButtons[0].click();
  for (let i = 0; i < 6; i += 1) await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.ok(doc.querySelectorAll('#player-video track').length >= 1, 'subtitle attached on episode 1');
  const providerButtons = [...doc.querySelectorAll('#player-providers-list .source-item')];
  assert.equal(providerButtons.length, 2, 'both providers listed in the player panel');
  const sibling = providerButtons.find((b) => !b.disabled);
  assert.ok(sibling, 'the sibling provider is selectable');
  sibling.click();
  for (let i = 0; i < 10; i += 1) await flush();
  assert.equal(fake.calls.lastEpisode, '2', 'the sibling provider fell back to its first episode');
  assert.equal(doc.querySelectorAll('#player-video track').length, 0, 'the outgoing episode’s subtitle must not reattach to the different episode');
  const timingRow = doc.querySelector('#player-sub-timing');
  assert.ok(!timingRow || timingRow.hidden, 'the timing row is gone/hidden with the dropped selection');
  fake.api.bridge.search = origSearch;
  fake.api.bridge.load = origLoad;
});

test('subtitles: a failed provider switch keeps the current episode’s selection (timing still applies)', async () => {
  const { window, fake } = await boot({ withSecondProvider: true });
  const doc = window.document;
  const seriesLoad2 = {
    name: 'Test Series', url: 'https://example.com/series-2', type: 'TvSeries',
    posterUrl: null, year: 2023, kind: 'tvseries',
    episodes: {
      None: [{ data: 'ep-2-data', name: 'Second', season: 1, episode: 2 }],
    },
  };
  const origLoad = fake.api.bridge.load;
  fake.api.bridge.load = async (provider, url) => (provider === 'fakeprovider2' ? seriesLoad2 : origLoad(provider, url));
  const origLoadLinks = fake.api.bridge.loadLinks;
  fake.api.bridge.loadLinks = async (provider, data, episode) => {
    if (provider === 'fakeprovider2') return { links: [], subtitles: [] }; // replacement stream unresolvable
    return origLoadLinks(provider, data, episode);
  };
  fake.api.subtitlePickFile = async () => ({ name: 'Pilot.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHello\n' });
  const origSearch = fake.api.bridge.search;
  fake.api.bridge.search = async (query, provider) => ({
    provider, query, page: 1, hasNext: false,
    items: [{ name: 'Test Series', url: provider === 'fakeprovider2' ? 'https://example.com/series-2' : 'https://example.com/series-1', type: 'TvSeries', posterUrl: null, year: 2023 }],
  });
  const blobs = [];
  const origCreate = window.URL.createObjectURL.bind(window.URL);
  window.URL.createObjectURL = (blob) => { blobs.push(blob); return origCreate(blob); };
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'test series';
  doc.querySelector('#search-go').click();
  await flush();
  doc.querySelector('#search-results .poster-card').click();
  await flush();
  doc.querySelectorAll('.episode-btn')[0].click();
  for (let i = 0; i < 6; i += 1) await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.ok(doc.querySelectorAll('#player-video track').length >= 1, 'subtitle attached on episode 1');
  assert.equal(blobs.length, 1, 'attach produced one blob');
  const sibling = [...doc.querySelectorAll('#player-providers-list .source-item')].find((b) => !b.disabled);
  sibling.click(); // sibling lacks ep 1 → falls back to ep 2 → but link resolution fails → switch aborts
  for (let i = 0; i < 10; i += 1) await flush();
  assert.equal(doc.querySelectorAll('#player-video track').length, 1, 'the still-playing episode keeps its track');
  const row = doc.querySelector('#player-sub-timing');
  assert.ok(row && !row.hidden, 'the timing row is still offered after the failed switch');
  const plusOne = [...row.querySelectorAll('.sub-timing-btn')].find((b) => b.dataset.delta === '1');
  plusOne.click(); // selection intact ⇒ re-attach with +1.0s cue shift
  for (let i = 0; i < 6; i += 1) await flush();
  assert.equal(blobs.length, 2, 'the failed switch left the selection usable — the nudge re-attached');
  assert.match(await blobs[1].text(), /00:00:02\.000 --> 00:00:05\.000/, 'cues moved by the requested +1.0s');
  fake.api.bridge.search = origSearch;
  fake.api.bridge.load = origLoad;
  fake.api.bridge.loadLinks = origLoadLinks;
});

test('subtitles: autoplay/keyboard next episode drops the previous episode’s subtitle', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.subtitlePickFile = async () => ({ name: 'Pilot.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHello\n' });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  doc.querySelectorAll('.episode-btn')[0].click();
  for (let i = 0; i < 6; i += 1) await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.ok(doc.querySelectorAll('#player-video track').length >= 1, 'subtitle attached on episode 1');
  // 'n' shortcut → playNextEpisode → playEpisode → startPlayback → openPlayer (same path as autoplay-ended and the Next Episode button)
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'n', bubbles: true }));
  for (let i = 0; i < 10; i += 1) await flush();
  assert.equal(fake.calls.lastEpisode, '2', 'episode 2 resolution requested via the next-episode shortcut');
  assert.equal(doc.querySelectorAll('#player-video track').length, 0, 'episode 2 must not inherit episode 1’s subtitle');
});

test('subtitles: provider-sub attach on ep 1, episode-grid switch to ep 2, nothing re-attaches by itself', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  const epButtons = doc.querySelectorAll('.episode-btn');
  epButtons[0].click();
  for (let i = 0; i < 6; i += 1) await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  let enBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => {
    const s = b.querySelector('strong');
    return s && s.textContent.trim() === 'en';
  });
  assert.ok(enBtn, 'provider subtitle row exists');
  enBtn.click(); // attach ep1's provider sub (fast path: direct URL track)
  for (let i = 0; i < 6; i += 1) await flush();
  const src1 = doc.querySelector('#player-video track')?.src;
  assert.ok(src1 && src1.includes(encodeURIComponent('https://cdn.example.com/subs.vtt')), 'ep1 sub is a direct URL track');
  // Switch via the episode grid (the owner's exact repro path).
  doc.querySelector('#player-panel-toggle').click(); // close panel (grid is behind overlay)
  await flush();
  [...doc.querySelectorAll('.episode-btn')][1].click();
  for (let i = 0; i < 8; i += 1) await flush();
  assert.equal(doc.querySelectorAll('#player-video track').length, 0, 'ep2 starts with NO subtitle — nothing re-attached by itself');
  // The owner re-selects “en” on ep2: the provider serves the same URL, so the same file is used.
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  enBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => {
    const s = b.querySelector('strong');
    return s && s.textContent.trim() === 'en';
  });
  enBtn.click();
  for (let i = 0; i < 6; i += 1) await flush();
  const src2 = doc.querySelector('#player-video track')?.src;
  assert.equal(src2, src1, 'provider serves the SAME subtitle URL for every episode — same file attaches to ep2');
});

function setFakeFullscreen(window, on) {
  const doc = window.document;
  Object.defineProperty(doc, 'fullscreenElement', {
    configurable: true,
    get: () => (on ? doc.querySelector('#player-overlay') : null),
  });
  doc.dispatchEvent(new window.Event('fullscreenchange'));
}

test('fullscreen: update-ready prompt renders INSIDE the overlay top layer; roots return on exit', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const overlay = doc.querySelector('#player-overlay');
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  setFakeFullscreen(window, true);
  fake.updateHandlers.ready({ version: '1.0.99', url: 'https://example.com/release', canSelfUpdate: true, current: '1.0.0-test' });
  for (let i = 0; i < 6; i += 1) await flush();
  const modalRoot = doc.querySelector('#modal-root');
  assert.equal(modalRoot.hidden, false, 'update prompt opened');
  assert.equal(modalRoot.parentElement, overlay, 'modal root is parked inside the fullscreen overlay (top layer)');
  assert.equal(doc.querySelector('#toast-root').parentElement, overlay, 'toast root travels with the overlay too');
  setFakeFullscreen(window, false);
  assert.equal(modalRoot.parentElement, doc.body, 'modal root returns to the body in windowed mode');
  assert.equal(doc.querySelector('#toast-root').parentElement, doc.body, 'toast root returns to the body too');
});

test('fullscreen: subtitle From URL dialog opens inside the overlay (not hidden behind the top layer)', async () => {
  const { window } = await boot();
  const doc = window.document;
  const overlay = doc.querySelector('#player-overlay');
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  setFakeFullscreen(window, true);
  const urlBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From URL/.test(b.textContent));
  urlBtn.click();
  for (let i = 0; i < 6; i += 1) await flush();
  const modalRoot = doc.querySelector('#modal-root');
  assert.equal(modalRoot.hidden, false, 'the URL dialog is visible');
  assert.equal(modalRoot.parentElement, overlay, 'the dialog is inside the fullscreen overlay');
  assert.ok(doc.querySelector('#modal-card input'), 'the URL input is present in the dialog');
});

test('fullscreen: subtitle failure toast renders inside the overlay with the player', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const overlay = doc.querySelector('#player-overlay');
  fake.api.subtitlePickFile = async () => ({ name: 'Sub.srt', text: '1\n00:00:01,000 --> 00:00:04,000\nHi\n' });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const fileBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From file/.test(b.textContent));
  fileBtn.click();
  for (let i = 0; i < 8; i += 1) await flush();
  setFakeFullscreen(window, true);
  const track = doc.querySelector('#player-video track');
  track.dispatchEvent(new window.Event('error'));
  const toastRoot = doc.querySelector('#toast-root');
  assert.equal(toastRoot.parentElement, overlay, 'toast root is inside the fullscreen overlay');
  assert.match($toastRootText(doc), /Couldn’t load that subtitle/, 'the failure toast is readable during fullscreen');
});

test('fullscreen: an open modal owns the keyboard; closing it restores episode shortcuts', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  doc.querySelectorAll('.episode-btn')[0].click();
  for (let i = 0; i < 8; i += 1) await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  setFakeFullscreen(window, true);
  const urlBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /From URL/.test(b.textContent));
  urlBtn.click();
  for (let i = 0; i < 4; i += 1) await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, false, 'dialog open');
  assert.equal(fake.calls.lastEpisode, '1', 'episode 1 is playing');
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'n', bubbles: true }));
  for (let i = 0; i < 4; i += 1) await flush();
  assert.equal(fake.calls.lastEpisode, '1', 'the open dialog owns the keyboard — n is ignored');
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  for (let i = 0; i < 4; i += 1) await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'Escape closed the dialog');
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'the player stays open when its dialog closes');
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'n', bubbles: true }));
  for (let i = 0; i < 10; i += 1) await flush();
  assert.equal(fake.calls.lastEpisode, '2', 'after the dialog closes, the n shortcut advances episodes');
});

test('fullscreen: Choose quality from the player renders inside the overlay and a pick queues that quality', async () => {
  const { window, fake } = await boot({
    ffmpeg: true,
    links: [
      { source: 'TestHost', name: '1080p HD', url: 'https://cdn.example.com/movie-1080p.mp4', referer: null, quality: 1080, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
      { source: 'TestHost', name: '720p', url: 'https://cdn.example.com/movie-720p.mp4', referer: null, quality: 720, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
      { source: 'TestHost', name: '480p', url: 'https://cdn.example.com/movie-480p.mp4', referer: null, quality: 480, headers: {}, type: 'MP4', isM3u8: false, isDash: false, audioTracks: [] },
    ],
  });
  const doc = window.document;
  const overlay = doc.querySelector('#player-overlay');
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  setFakeFullscreen(window, true);
  doc.querySelector('#pc-download').click();
  for (let i = 0; i < 8; i += 1) await flush();
  const modalRoot = doc.querySelector('#modal-root');
  assert.equal(modalRoot.hidden, false, 'the Choose quality dialog is visible');
  assert.equal(modalRoot.parentElement, overlay, 'the dialog is parked inside the fullscreen overlay (top layer)');
  assert.match(doc.querySelector('#modal-card').textContent, /Choose quality/);
  const rows = [...doc.querySelectorAll('#modal-card .source-picker-row')];
  assert.equal(rows.length, 3, 'all direct quality variants are listed, best first');
  assert.match(rows[0].textContent, /1080p/);
  const row720 = rows.find((r) => /720p/.test(r.textContent));
  row720.click();
  for (let i = 0; i < 8; i += 1) await flush();
  const jobs = fake.api.downloads.__getJobs;
  assert.equal(jobs.length, 1, 'the picked quality is queued');
  assert.equal(jobs[0].url, 'https://cdn.example.com/movie-720p.mp4');
  assert.equal(doc.querySelector('#modal-root').hidden, false, 'download progress dialog shows inside the overlay');
  assert.equal(doc.querySelector('#modal-root').parentElement, overlay);
});

test('fullscreen: the player button icon and accessible name follow fullscreen state, incl. Escape/F11', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush(); await flush(); await flush();
  const btn = doc.querySelector('#pc-fullscreen');
  const enterIcon = doc.querySelector('#pc-fullscreen-enter');
  const exitIcon = doc.querySelector('#pc-fullscreen-exit');
  assert.equal(btn.getAttribute('aria-label'), 'Enter fullscreen');
  assert.equal(btn.title, 'Fullscreen');
  assert.equal(enterIcon.hidden, false);
  assert.equal(exitIcon.hidden, true);
  // Fullscreen entered/exited WITHOUT the button (Escape, F11): state must still follow.
  setFakeFullscreen(window, true);
  assert.equal(btn.getAttribute('aria-label'), 'Exit fullscreen');
  assert.equal(btn.title, 'Exit fullscreen');
  assert.equal(enterIcon.hidden, true);
  assert.equal(exitIcon.hidden, false);
  setFakeFullscreen(window, false);
  assert.equal(btn.getAttribute('aria-label'), 'Enter fullscreen');
  assert.equal(enterIcon.hidden, false);
  assert.equal(exitIcon.hidden, true);
  // Drive the click path end-to-end with a stubbed fullscreen API.
  const overlay = doc.querySelector('#player-overlay');
  overlay.requestFullscreen = async () => setFakeFullscreen(window, true);
  doc.exitFullscreen = async () => setFakeFullscreen(window, false);
  btn.click();
  await flush();
  assert.equal(btn.getAttribute('aria-label'), 'Exit fullscreen');
  assert.equal(exitIcon.hidden, false);
  assert.equal(enterIcon.hidden, true);
  btn.click();
  await flush();
  assert.equal(btn.getAttribute('aria-label'), 'Enter fullscreen');
  assert.equal(enterIcon.hidden, false);
  assert.equal(exitIcon.hidden, true);
  // Closing the player re-asserts the enter state immediately.
  setFakeFullscreen(window, true);
  doc.querySelector('#player-back').click();
  await flush(); await flush();
  assert.equal(btn.getAttribute('aria-label'), 'Enter fullscreen');
});

test('subtitle shift: WebVTT short-form cues (MM:SS.mmm) move with the offset', async () => {
  const { window } = await boot();
  const shift = window.CinelabSubtitle.shiftVttCues;
  const vtt = ['WEBVTT', '', '00:01.000 --> 00:02.000', 'Short form cue'].join('\n');
  const out = shift(vtt, 1000);
  assert.match(out, /00:00:02\.000 --> 00:00:03\.000/, 'short-form cue shifted');
  assert.match(out, /Short form cue/);
  const clamped = shift(vtt, -1500);
  assert.match(clamped, /00:00:00\.000 --> 00:00:00\.500/, 'straddling short-form cue clamps at zero');
  const dropped = shift(vtt, -3000);
  assert.doesNotMatch(dropped, /Short form cue/, 'cue wholly before the offset is dropped');
});

test('subtitle shift: a whitespace-only blank line does not glue the next cue into the previous one', async () => {
  const { window } = await boot();
  const shift = window.CinelabSubtitle.shiftVttCues;
  const vtt = ['WEBVTT', '', '00:00:10.000 --> 00:00:12.000', 'First', '   ', '00:00:20.000 --> 00:00:22.000', 'Second'].join('\n');
  const out = shift(vtt, 1000);
  assert.match(out, /00:00:11\.000 --> 00:00:13\.000/);
  assert.match(out, /00:00:21\.000 --> 00:00:23\.000/);
  const cueCount = (out.match(/-->/g) || []).length;
  assert.equal(cueCount, 2, 'both cues stay separate cues');
});

test('SRT conversion: whitespace-only separator between cues no longer merges them', async () => {
  const { window } = await boot();
  const toVtt = window.CinelabSubtitle.toWebVtt;
  const srt = '1\n00:00:01,000 --> 00:00:02,000\nFirst\n   \n2\n00:00:03,000 --> 00:00:04,000\nSecond\n';
  const vtt = toVtt(srt);
  const cues = vtt.split('\n\n').filter((b) => b.includes('-->'));
  assert.equal(cues.length, 2, 'two cues, not one merged cue');
  assert.match(cues[0], /First/);
  assert.doesNotMatch(cues[0], /Second/);
  assert.doesNotMatch(cues[0], /00:00:03/);
  assert.match(cues[1], /Second/);
});

test('ASS conversion: a mid-line Text field keeps only the Text, never trailing MarginL/MarginV', async () => {
  const { window } = await boot();
  const toVtt = window.CinelabSubtitle.toWebVtt;
  const ass = [
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize',
    'Style: Default,Arial,20',
    '[Events]',
    'Format: Start, End, Text, MarginL, MarginV',
    'Dialogue: 0:00:01.00,0:00:02.00,Hello,10,20',
    'Dialogue: 0:00:03.00,0:00:04.00,Hello, World,10,20',
  ].join('\n');
  const vtt = toVtt(ass);
  assert.ok(vtt.split('\n').includes('Hello'), 'comma-less mid-line Text stays clean');
  assert.ok(vtt.split('\n').includes('Hello, World'), 'a comma INSIDE the Text field survives');
  assert.doesNotMatch(vtt, /10,20/, 'trailing MarginL/MarginV never leak into the dialogue');
  assert.doesNotMatch(vtt, /Default/);
});

test('OpenSubtitles: a download landing after the user left the episode is never attached', async () => {
  const { window, fake } = await boot({ secretSet: { openSubtitlesApiKey: true } });
  const doc = window.document;
  const srt = '1\n00:00:01,000 --> 00:00:04,000\nEp1 sub\n';
  fake.api.openSubtitlesSearch = async () => ({
    status: 'ok',
    total: 1,
    results: [{ id: 1, lang: 'en', release: 'Show.S01E01.WEB', fileId: 42, fileName: 'show.s01e01.srt', downloads: 1, rating: 9, hearingImpaired: false, uploader: null }],
  });
  let releaseDownload = null;
  fake.api.openSubtitlesDownload = () => new Promise((res) => {
    releaseDownload = () => res({ status: 'ok', fileName: 'show.s01e01.srt', text: srt });
  });
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  doc.querySelectorAll('.episode-btn')[0].click();
  for (let i = 0; i < 8; i += 1) await flush();
  doc.querySelector('#player-panel-toggle').click();
  await flush();
  const osBtn = [...doc.querySelectorAll('#player-subs-list .source-item')].find((b) => /Search OpenSubtitles/.test(b.textContent));
  osBtn.click();
  await flush();
  const modal = doc.querySelector('#modal-root');
  const searchBtn = [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Search');
  searchBtn.click();
  await flush();
  await flush();
  const row = modal.querySelector('.os-row');
  assert.ok(row, 'one result rendered');
  row.click(); // fires the download — promise held open until releaseDownload()
  // The user moves on to episode 2 before the download lands.
  [...doc.querySelectorAll('.episode-btn')][1].click();
  for (let i = 0; i < 8; i += 1) await flush();
  releaseDownload();
  for (let i = 0; i < 10; i += 1) await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'the modal closed when the download landed');
  assert.equal(doc.querySelectorAll('#player-video track').length, 0, 'ep1 subtitle never attaches to episode 2');
  assert.equal(doc.querySelector('#player-subs-list .sub-external-row'), null, 'no external row added for the abandoned session');
  assert.match($toastRootText(doc), /not attached/, 'the user is told the subtitle was not attached');
});

test('launch auto-update: extensions that updated raise a modal naming them', async () => {
  const { window } = await boot({
    checkUpdatesOnLaunch: true,
    pluginsUpdateAll: [
      { updated: true, plugin: { name: 'ProviderX Reloaded' } },
      { updated: true, plugin: { name: 'ProviderY' } },
      { updated: false, plugin: { name: 'ProviderZ' } }, // up to date — not listed
    ],
  });
  const doc = window.document;
  await flush();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'update modal raised at launch');
  assert.match(modal.textContent, /Extensions updated/);
  assert.match(modal.textContent, /ProviderX Reloaded/);
  assert.match(modal.textContent, /ProviderY/);
  assert.equal(modal.textContent.includes('ProviderZ'), false, 'up-to-date extensions are not listed');
});

test('launch auto-update: updates and failures share one modal with both lists', async () => {
  const { window } = await boot({
    checkUpdatesOnLaunch: true,
    pluginsUpdateAll: [
      { updated: true, plugin: { name: 'ProviderX' } },
      { updated: false, error: 'repository unreachable', id: 'p2', name: 'ProviderY' },
    ],
  });
  const doc = window.document;
  await flush();
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false);
  assert.match(modal.textContent, /some failed/i);
  assert.match(modal.textContent, /ProviderX/);
  assert.match(modal.textContent, /ProviderY — repository unreachable/);
});

test('launch auto-update: failure with zero updates shows an error toast, not a modal', async () => {
  const { window } = await boot({
    checkUpdatesOnLaunch: true,
    pluginsUpdateAll: [{ updated: false, error: 'manifest missing', id: 'p1', name: 'ProviderQ' }],
  });
  const doc = window.document;
  await flush();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'no modal for a pure-failure launch');
  assert.match(doc.querySelector('#toast-root').textContent, /ProviderQ/);
});

test('launch auto-update: everything up to date stays quiet', async () => {
  const { window } = await boot({
    checkUpdatesOnLaunch: true,
    pluginsUpdateAll: [{ updated: false, plugin: { name: 'ProviderX' } }],
  });
  const doc = window.document;
  await flush();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'no modal when nothing changed');
  assert.equal(doc.querySelector('#toast-root').textContent.includes('Extensions updated'), false);
});

test('explore: picking a genre switches to discover, renders results and reveals clear-filters', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = '#/explore';
  await flush();
  await flush();
  assert.match(doc.querySelector('#explore-grid').textContent, /Explore Title/, 'section list rendered first');
  const genre = doc.querySelector('#explore-genre');
  assert.ok(genre.options.length > 1, 'genre options were filled from TMDB');
  genre.value = '28';
  const discoverCallsBefore = fake.calls.tmdbDiscover.length; // boot already fired one for the Home discover strip
  genre.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush();
  await flush();
  assert.equal(fake.calls.tmdbDiscover.length, discoverCallsBefore + 1);
  assert.equal(fake.calls.tmdbDiscover[fake.calls.tmdbDiscover.length - 1].genre, '28');
  assert.match(doc.querySelector('#explore-grid').textContent, /Discover Movie 1/);
  assert.equal(doc.querySelector('#explore-clear-filters').hidden, false, 'clear-filters button appears');
  // back to sections
  doc.querySelector('#explore-clear-filters').click();
  await flush();
  await flush();
  assert.match(doc.querySelector('#explore-grid').textContent, /Explore Title/, 'cleared back to the TMDB sections');
  assert.equal(doc.querySelector('#explore-clear-filters').hidden, true);
});

test('explore: year filter drives discover server-side; newest sort respected', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = '#/explore';
  await flush();
  await flush();
  const year = doc.querySelector('#explore-year');
  year.value = '2024';
  year.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush();
  await flush();
  const sort = doc.querySelector('#explore-sort');
  sort.value = 'newest';
  sort.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush();
  await flush();
  const exploreCalls = fake.calls.tmdbDiscover.filter((c) => c.year === '2024' || c.sort === 'newest');
  assert.equal(exploreCalls.length, 2);
  assert.equal(exploreCalls[0].year, '2024');
  assert.equal(exploreCalls[1].sort, 'newest');
  assert.equal(exploreCalls[1].year, '2024');
});

test('home: TMDB discover grid renders with filters and media-type switch', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 8 && doc.querySelector('#home-tmdb-grid').children.length === 0; i += 1) await flush();
  assert.equal(doc.querySelector('#home-tmdb').hidden, false, 'discover section visible with a key');
  assert.match(doc.querySelector('#home-tmdb-grid').textContent, /Discover Movie 1/);
  const genre = doc.querySelector('#home-genre');
  genre.value = '28';
  genre.dispatchEvent(new window.Event('change', { bubbles: true }));
  await flush();
  await flush();
  assert.equal(fake.calls.tmdbDiscover.some((c) => c.genre === '28'), true, 'genre forwarded to discover');
  const tvBtn = [...doc.querySelectorAll('#home-discover-media button')].find((b) => b.dataset.dm === 'tv');
  tvBtn.click();
  await flush();
  await flush();
  assert.equal(fake.calls.tmdbDiscover[fake.calls.tmdbDiscover.length - 1].mediaType, 'tv');
  assert.match(doc.querySelector('#home-tmdb-grid').textContent, /Discover TV 1/);
});

test('home: type filter hides non-matching cards and collapses fully-hidden rows', async () => {
  const { window } = await boot();
  const doc = window.document;
  const rows = () => [...doc.querySelectorAll('#home-body .section-row')];
  const visibleCards = () => [...doc.querySelectorAll('#home-body .poster-card')].filter((c) => c.dataset.filterHidden !== '1');
  for (let i = 0; i < 8 && visibleCards().length < 3; i += 1) await flush();
  assert.ok(visibleCards().length >= 3, 'provider rows render before filtering');
  const liveBtn = [...doc.querySelectorAll('#home-type button')].find((b) => b.dataset.ht === 'live');
  const bar = doc.querySelector('#home-type-bar');
  assert.equal(bar.hidden, false, 'filter bar revealed once provider rows exist');
  liveBtn.click();
  await flush();
  const visible = visibleCards();
  assert.ok(visible.length >= 1, 'live items remain');
  for (const card of visible) assert.equal(card.dataset.filterType, 'live');
  const hiddenRows = rows().filter((r) => r.classList.contains('filtered-empty'));
  assert.ok(hiddenRows.length >= 1, 'rows without live items collapse');
  const allBtn = [...doc.querySelectorAll('#home-type button')].find((b) => b.dataset.ht === 'all');
  allBtn.click();
  await flush();
  assert.equal(visibleCards().length, [...doc.querySelectorAll('#home-body .poster-card')].length, 'All restores everything');
});

test('PiP window keeps the video alive when the player closes; closing PiP tears it down', async () => {
  let fakePip = null;
  const { window } = await boot({ prepareWindow: (w) => { fakePip = attachFakeDocumentPip(w); } });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush(); await flush(); await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false);
  // Open PiP — the live <video> element moves into the PiP window
  doc.querySelector('#pc-pip').click();
  await flush(); await flush();
  assert.ok(fakePip, 'document PiP window was requested');
  const pipVideo = fakePip.document.querySelector('#player-video');
  assert.ok(pipVideo, 'video element moved into the PiP window');
  assert.equal(doc.querySelector('#player-video'), null, 'video no longer in the main document');
  // Close the player while PiP is up — playback must NOT be torn down
  doc.querySelector('#player-back').click();
  await flush(); await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'overlay closed');
  assert.ok(pipVideo.parentElement, 'video still attached inside the PiP window');
  assert.ok(pipVideo.getAttribute('src'), 'stream not torn down while PiP is open');
  assert.equal(doc.querySelector('#pc-pip').getAttribute('aria-pressed'), 'true');
  // The user explicitly closing the PiP window ends playback for real
  fakePip.document.querySelector('#pip-hud button[aria-label="Close picture in picture"]').click();
  await flush(); await flush();
  assert.equal(pipVideo.getAttribute('src'), null, 'stream torn down after PiP closed');
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'player stays closed');
  assert.equal(doc.querySelector('#player-video'), pipVideo, 'video returned to the (hidden) overlay');
  assert.equal(doc.querySelector('#pc-pip').getAttribute('aria-pressed'), 'false');
});

test('Back to app raises the app; if the browser then kills PiP, playback falls back into the player', async () => {
  let fakePip = null;
  const { window, fake } = await boot({ prepareWindow: (w) => { fakePip = attachFakeDocumentPip(w); } });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush(); await flush(); await flush();
  doc.querySelector('#pc-pip').click();
  await flush(); await flush();
  const pipVideo = fakePip.document.querySelector('#player-video');
  // Leave the player while PiP is up (same as the existing PiP test).
  doc.querySelector('#player-back').click();
  await flush(); await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'overlay hidden, PiP holding the stream');
  // The “Back to app” button: must NOT close PiP.
  const backToApp = fakePip.document.querySelector('#pip-hud button[aria-label="Back to app"]');
  assert.ok(backToApp, 'Back to app button exists in the PiP HUD');
  backToApp.click();
  await flush(); await flush();
  assert.equal(fakePip.closed, false, 'clicking Back to app does not close the PiP window');
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'overlay stays hidden — PiP keeps the stream');
  assert.ok(pipVideo.getAttribute('src'), 'stream still attached to the PiP video');
  // …and even if the browser/OS kills the PiP window right after the raise,
  // playback falls back into the in-app player instead of being torn down.
  fakePip.close();
  await flush(); await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'overlay reappears after the PiP focus kill');
  assert.ok(pipVideo.getAttribute('src'), 'stream not torn down — playback survives');
  assert.equal(doc.querySelector('#player-video'), pipVideo, 'video element restored into the player overlay');
  assert.equal(doc.querySelector('#pc-pip').getAttribute('aria-pressed'), 'false');
});

test('Outsider kill of the floating player (e.g. window-level fullscreen) lands back in the player — stream not torn down', async () => {
  let fakePip = null;
  const { window } = await boot({ prepareWindow: (w) => { fakePip = attachFakeDocumentPip(w); } });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush(); await flush(); await flush();
  doc.querySelector('#pc-pip').click();
  await flush(); await flush();
  const pipVideo = fakePip.document.querySelector('#player-video');
  assert.ok(pipVideo, 'video moved into the PiP window');
  // Minimize the player — back-to-app semantics: playback continues in the floating window.
  doc.querySelector('#player-back').click();
  await flush(); await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'overlay hidden, PiP holding the stream');
  // Well after the raise race window, the browser/OS kills the floating window — this is not
  // the user asking to stop (e.g. window-level fullscreen makes Chromium drop the PiP window).
  fakePip.close();
  await flush(); await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'the player comes back instead of closing');
  assert.ok(pipVideo.getAttribute('src'), 'stream NOT torn down');
  assert.equal(doc.querySelector('#player-video'), pipVideo, 'video restored into the overlay');
  assert.equal(doc.querySelector('#pc-pip').getAttribute('aria-pressed'), 'false');
  assert.match($toastRootText(doc), /Back in the player/, 'user is told the player came back');
});

test('F while the player is minimized brings it back in fullscreen', async () => {
  let fakePip = null;
  const { window } = await boot({ prepareWindow: (w) => { fakePip = attachFakeDocumentPip(w); } });
  const doc = window.document;
  const overlay = doc.querySelector('#player-overlay');
  let fullscreenRequested = false;
  overlay.requestFullscreen = async () => { fullscreenRequested = true; setFakeFullscreen(window, true); };
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush(); await flush(); await flush();
  doc.querySelector('#pc-pip').click();
  await flush(); await flush();
  const pipVideo = fakePip.document.querySelector('#player-video');
  const srcBefore = pipVideo.getAttribute('src');
  doc.querySelector('#player-back').click();
  await flush(); await flush();
  assert.equal(overlay.hidden, true, 'minimized');
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'f', bubbles: true }));
  await flush(); await flush();
  assert.equal(fullscreenRequested, true, 'fullscreen requested inside the user gesture');
  assert.equal(overlay.hidden, false, 'player is back on screen');
  assert.equal(doc.querySelector('#player-video'), pipVideo, 'video returned from the floating window');
  assert.equal(fakePip.closed, true, 'the floating window was closed with the player back');
  assert.equal(doc.querySelector('#pc-fullscreen-exit').hidden, false, 'button shows the exit-fullscreen state');
  assert.equal(pipVideo.getAttribute('src'), srcBefore, 'stream not torn down — same media URL');
});

test('Document PiP mirrors the active subtitle cue inside the floating window', async () => {
  let fakePip = null;
  const { window, fake } = await boot({ prepareWindow: (w) => { fakePip = attachFakeDocumentPip(w); } });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush(); await flush(); await flush();
  // jsdom's textTracks is an inert empty list — stub one track with an active cue.
  const videoEl = doc.querySelector('#player-video');
  const fakeTrack = { mode: 'showing', activeCues: [{ text: 'Hello from PiP' }] };
  const tracksList = [fakeTrack];
  Object.defineProperty(videoEl, 'textTracks', { configurable: true, get: () => tracksList });
  doc.querySelector('#pc-pip').click();
  await flush(); await flush();
  assert.ok(fakePip, 'document PiP window opened');
  assert.equal(fakeTrack.mode, 'hidden', 'native cues muted while PiP is open — the mirror renders instead');
  await new Promise((resolve) => setTimeout(resolve, 250));
  const pipSubs = fakePip.document.querySelector('#pip-subs');
  assert.ok(pipSubs, 'mirror overlay exists in the PiP document');
  assert.match(pipSubs.textContent, /Hello from PiP/, 'the active cue is mirrored into the floating window');
  assert.equal(pipSubs.style.display, 'block');
  fakeTrack.activeCues = [];
  await new Promise((resolve) => setTimeout(resolve, 250));
  assert.equal(pipSubs.style.display, 'none', 'mirror hides when no cue is active');
  fakePip.close();
  await flush(); await flush();
  assert.equal(fakeTrack.mode, 'showing', 'native cue rendering restored when PiP closes');
});

test('PiP timeline seeks through the ffmpeg restart; the back button restores the player', async () => {
  let fakePip = null;
  const { window, fake } = await boot({
    ffmpeg: true,
    probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' },
    linkUrl: 'https://cdn.example.com/video.mkv',
    prepareWindow: (w) => { fakePip = attachFakeDocumentPip(w); },
  });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush(); await flush(); await flush();
  doc.querySelector('#pc-pip').click();
  await flush(); await flush();
  const seek = fakePip.document.querySelector('#pip-seek');
  assert.ok(seek, 'PiP timeline slider exists');
  assert.equal(seek.disabled, false, 'slider enabled with a probed finite duration');
  seek.value = '500';
  seek.dispatchEvent(new window.Event('change'));
  await flush(); await flush(); await flush();
  assert.equal(fake.calls.transcodeUrlCalls.length, 2, 'the PiP seek issued its own restart');
  assert.equal(fake.calls.transcodeUrlCalls[1].ss, 3600, 'half of a 7200 s stream seeks ffmpeg to 3600');
  // The back button returns to the full player without stopping playback
  const pipVideo = fakePip.document.querySelector('#player-video');
  // "Back to app" raises the app window but keeps the floating player alive
  fakePip.document.querySelector('#pip-hud button[aria-label="Back to app"]').click();
  await flush(); await flush();
  assert.equal(fake.calls.focusApp, 1, 'back button asked the main process to focus the app');
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'PiP stays open — the video is still inside the floating window');
  // closing the floating player ends playback (pipHold path): video returns to the
  // overlay, the stream tears down, the overlay stays hidden
  fakePip.document.querySelector('#pip-hud button[aria-label="Close picture in picture"]').click();
  await flush(); await flush();
  assert.equal(doc.querySelector('#player-video'), pipVideo, 'video returned to the overlay');
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'player stays closed — playback ended with PiP');
  assert.equal(doc.querySelector('#pc-pip').getAttribute('aria-pressed'), 'false');
});

test('downloads re-render does not re-append rows while nothing changed (click-stable)', async () => {
  // Regression: renderDownloads unconditionally appendChild'ed every row on each
  // progress tick — the detach/re-insert mid-gesture swallowed cancel/remove/retry
  // clicks while a download was active. The list must not move at all when the job
  // set, order and signatures are unchanged.
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.downloads.enqueue({ name: 'vid', url: 'https://cdn.example.com/v.mp4' });
  window.location.hash = '#/downloads';
  await flush(); await flush();
  const list = doc.querySelector('#downloads-list');
  const row = list.querySelector('.download-row');
  assert.ok(row, 'row rendered for the active job');
  const before = list.querySelector('.icon-btn');
  let appends = 0;
  const origAppend = list.appendChild.bind(list);
  list.appendChild = (n) => { appends += 1; return origAppend(n); };
  // Navigate away and back — two full route renders with no job change
  window.location.hash = '#/home';
  await flush(); await flush();
  window.location.hash = '#/downloads';
  await flush(); await flush();
  assert.equal(list.querySelector('.download-row'), row, 'row node is reused across renders');
  assert.equal(list.querySelector('.icon-btn'), before, 'action button node is untouched');
  assert.equal(appends, 0, 'no DOM re-append when order and signatures are unchanged');
});

test('download all restores the repo button without waiting for the bridge reload', async () => {
  // Regression: plugins:applyToBridge recompiles every enabled extension in the JVM
  // and can take minutes. It was awaited before the toast and the finally block, so a
  // finished batch left the button stuck on "Downloading… 94/94" with no feedback.
  const { window, fake } = await boot();
  const doc = window.document;
  const repo = { url: 'https://repo.example.com/repo.json', name: 'FakeRepo', description: '', iconUrl: null, enabled: true };
  const pluginEntry = {
    repo, installed: false,
    plugin: { name: 'FakePlugin', internalName: 'fakeplugin', description: '', version: '1.0.0', tvTypes: ['Movie'], language: 'en' },
  };
  let bridgeReload = 0;
  fake.api.repos.list = async () => [repo];
  fake.api.repos.availablePlugins = async () => [pluginEntry];
  let installMissingArgs = null;
  fake.api.plugins.installMissing = async (repoUrl) => { installMissingArgs = repoUrl; pluginEntry.installed = true; return { total: 1, installed: 1, failed: [] }; };
  fake.api.plugins.applyToBridge = async () => { bridgeReload += 1; return new Promise(() => {}); }; // bridge never finishes
  window.location.hash = '#/extensions';
  await flush(); await flush();
  const dlBtn = doc.querySelector('.download-all-btn');
  assert.ok(dlBtn, 'download-all button rendered');
  dlBtn.click();
  await flush(); await flush();
  const root = doc.querySelector('#modal-root');
  const confirmBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Download missing');
  assert.ok(confirmBtn, 'confirm modal shown');
  confirmBtn.click();
  await flush(); await flush(); await flush(); await flush();
  const stuck = [...doc.querySelectorAll('button')].find((b) => /Downloading…/.test(b.textContent || ''));
  assert.equal(stuck, undefined, 'no button left stuck on "Downloading…"');
  assert.equal(installMissingArgs, repo.url, 'only the missing set was requested');
  assert.equal(bridgeReload, 1, 'bridge reload kicked off in the background');
});

test('discover survives a repository fetch error — the section renders the failure, not a crash', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const repo = { url: 'https://repo.example.com/broken.json', name: 'BrokenRepo', iconUrl: null };
  fake.api.repos.list = async () => [repo];
  fake.api.repos.availablePlugins = async () => [{ repo, error: 'repo timed out', plugin: null }];
  window.location.hash = '#/extensions';
  await flush(); await flush();
  const section = doc.querySelector('#discover-body');
  assert.ok(section, 'discover body rendered');
  assert.match(section.textContent, /BrokenRepo/);
  assert.match(section.textContent, /repo timed out/);
});

test('orphan extensions from a removed repository render with a working Remove action', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  let uninstalled = null;
  fake.api.plugins.uninstall = async (id) => { uninstalled = id; return { ok: true }; };
  const orphanEntry = { repo: { url: 'https://repo.example.com/gone.json', name: '(removed repository)', iconUrl: null }, plugin: null, orphan: { internalName: 'goneext', name: 'GoneExt', version: '1.2.3' }, installed: true, enabled: true, updateAvailable: false };
  fake.api.repos.list = async () => [];
  fake.api.repos.availablePlugins = async () => [orphanEntry];
  window.location.hash = '#/extensions';
  await flush(); await flush();
  assert.match(doc.querySelector('#discover-body').textContent, /GoneExt/);
  assert.match(doc.querySelector('#discover-body').textContent, /removed repository/i);
  const removeBtn = [...doc.querySelectorAll('#discover-body button')].find((b) => b.textContent.trim() === 'Remove');
  assert.ok(removeBtn, 'orphan card has a Remove button');
  removeBtn.click();
  await flush(); await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'confirm modal shown');
  const confirm = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Remove');
  confirm.click();
  await flush(); await flush(); await flush();
  assert.equal(uninstalled, 'goneext');
});

test('live stream (no detected duration): keyboard seek refuses instead of storming the transcoder', async () => {
  // Regression (user report, on-device live TV): seeking a stream whose ffprobe
  // yields no duration spawned one ffmpeg -ss attempt per seek, each failing and
  // each toasting "Seek failed on this source" — 9+ stacked toasts over Settings.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: NaN, audioCodec: 'aac', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/live.mp4' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const before = fake.calls.transcodeUrlCalls.length;
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  await flush();
  assert.equal(fake.calls.transcodeUrlCalls.length, before, 'no ffmpeg restart for a seek on a durationless stream');
  assert.match($toastRootText(doc), /Seeking is unavailable/, 'one honest explanation instead of a retry loop');
  assert.doesNotMatch($toastRootText(doc), /Seek failed on this source/);
});

test('ghost error while the player overlay is closed toasts and does nothing', async () => {
  // Regression (user report): the <video> kept firing errors after the player was
  // torn down; the seek-recovery path re-attached the source and toasted on the
  // Settings screen. With the overlay hidden and no PiP, errors are ignored.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  const video = doc.querySelector('#player-video');
  const before = fake.calls.transcodeUrlCalls.length;
  for (let i = 0; i < 3; i += 1) video.dispatchEvent(new window.Event('error'));
  await flush();
  await flush();
  assert.equal(fake.calls.transcodeUrlCalls.length, before, 'no re-attach from a closed player');
  assert.equal($toastRootText(doc).trim(), '', 'no toast from a closed player');
});

test('seek failure chain: one recovery re-attach, one "Seek failed" toast, no storm', async () => {
  // Regression (user report): interleaved errors (not one synchronous burst) used to
  // re-arm the recovery and re-toast without bound — attachSource reset the recovery
  // budget, and every ffmpeg restart re-armed the toast guard.
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv' });
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  seek.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true }));
  await flush();
  await flush();
  await flush();
  const video = doc.querySelector('#player-video');
  for (let i = 0; i < 6; i += 1) {
    video.dispatchEvent(new window.Event('error'));
    await flush();
    await flush();
  }
  const seekFailed = ($toastRootText(doc).match(/Seek failed on this source/g) || []).length;
  assert.equal(seekFailed, 1, `the seek-failure toast must fire once per seek, got ${seekFailed}`);
  assert.ok(fake.calls.transcodeUrlCalls.length <= 3, `bounded re-attach budget, got ${fake.calls.transcodeUrlCalls.length} ffmpeg restarts`);
});

/* ── Keyboard & focus-management regressions (UX bugs 1–4) ───────────────── */

test('player: Space on a focused player button does not toggle playback', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'player is open');

  let mediaCalls = 0;
  window.__playIds = [];
  window.HTMLMediaElement.prototype.play = function play() { mediaCalls += 1; window.__playIds.push(this.id); return Promise.resolve(); };
  window.HTMLMediaElement.prototype.pause = function pause() { mediaCalls += 1; window.__playIds.push('pause:' + this.id); };

  const mute = doc.querySelector('#pc-mute');
  mute.focus();
  const evt = new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
  mute.dispatchEvent(evt);
  assert.equal(evt.defaultPrevented, false, 'Space must stay available for the focused button activation');
  assert.equal(mediaCalls, 0, 'the global Space shortcut must not hijack a focused player button');

  // Space on the non-interactive overlay skips the pre-roll intro (spec: Space skips),
  // which tears the intro down and starts the deferred main playback — the global
  // toggle-play shortcut must not ALSO fire behind the intro.
  const overlay = doc.querySelector('#player-overlay');
  const evt2 = new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
  overlay.dispatchEvent(evt2);
  assert.equal(evt2.defaultPrevented, true);
  assert.equal(doc.querySelector('#preroll').hidden, true, 'Space skipped the intro');
  assert.equal(window.__playIds.filter((id) => id === 'player-video').length, 1, 'main playback started exactly once (not behind the intro)');
  assert.equal(window.__playIds.filter((id) => id === 'pause:preroll-video').length, 1, 'intro video paused during teardown');

  // with the intro gone, Space on the overlay toggles playback again
  const evt3 = new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
  overlay.dispatchEvent(evt3);
  assert.equal(window.__playIds.filter((id) => id === 'player-video').length, 2, 'Space toggles playback once the intro is out of the way');
});

test('modal: focus moves in on open, Tab is trapped, Escape closes and focus returns to the trigger', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/m', url: 'https://example.com/m', type: 'Movie', title: 'Focus Probe', provider: 'fakeprovider', addedAt: Date.now() });
  window.location.hash = '#/library';
  await flush();
  const clear = doc.querySelector('#library-clear');
  clear.focus();
  assert.equal(doc.activeElement, clear, 'trigger focused before the dialog opens');

  clear.click();
  await flush();
  await new Promise((resolve) => setTimeout(resolve, 50)); // rAF focus move
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'confirm dialog is open');
  const card = doc.querySelector('#modal-card');
  assert.ok(card.contains(doc.activeElement), 'focus moved into the dialog');

  // Tab on the last focusable wraps to the first; Shift+Tab on the first wraps to the last.
  const items = [...card.querySelectorAll('button')].filter((b) => !b.disabled);
  const first = items[0];
  const last = items[items.length - 1];
  last.focus();
  const tab = new window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
  last.dispatchEvent(tab);
  assert.equal(doc.activeElement, first, 'Tab wraps from the last control to the first');
  assert.equal(tab.defaultPrevented, true);
  const shiftTab = new window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
  first.dispatchEvent(shiftTab);
  assert.equal(doc.activeElement, last, 'Shift+Tab wraps from the first control to the last');
  assert.equal(shiftTab.defaultPrevented, true);

  // Escape closes and hands focus back to the trigger.
  const esc = new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  doc.dispatchEvent(esc);
  await flush();
  assert.equal(root.hidden, true, 'Escape closed the dialog');
  assert.equal(doc.activeElement, clear, 'focus returned to the triggering control');
});

test('modal: Escape on a confirm dialog resolves the action as cancelled', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/keep', url: 'https://example.com/keep', type: 'Movie', title: 'Keep Me', provider: 'fakeprovider', addedAt: Date.now() });
  window.location.hash = '#/library';
  await flush();
  const before = (await fake.api.library.list()).length;
  doc.querySelector('#library-clear').click();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, false, 'confirm dialog is open');
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await flush();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'dialog closed on Escape');
  assert.equal(await fake.api.library.list().then((l) => l.length), before, 'library was NOT cleared — the confirm promise resolved as cancelled, not left pending');
});

test('modal: backdrop click resolves the confirm as cancelled (no pending action)', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/keep2', url: 'https://example.com/keep2', type: 'Movie', title: 'Keep Me Too', provider: 'fakeprovider', addedAt: Date.now() });
  window.location.hash = '#/library';
  await flush();
  const before = (await fake.api.library.list()).length;
  doc.querySelector('#library-clear').click();
  await flush();
  doc.querySelector('#modal-backdrop').dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await flush();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'backdrop click closed the dialog');
  assert.equal(await fake.api.library.list().then((l) => l.length), before, 'library was NOT cleared');
});

test('seek slider: exposes value/min/max to assistive tech and updates on timeupdate', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  const seek = doc.querySelector('#seek');
  assert.equal(seek.getAttribute('role'), 'slider');
  // give the jsdom media element a concrete timeline
  const video = doc.querySelector('#player-video');
  Object.defineProperty(video, 'duration', { value: 7200, configurable: true });
  Object.defineProperty(video, 'currentTime', { value: 125, configurable: true, writable: true });
  video.dispatchEvent(new window.Event('timeupdate'));
  await flush();
  assert.equal(seek.getAttribute('aria-valuemin'), '0');
  assert.equal(seek.getAttribute('aria-valuemax'), '7200');
  assert.equal(seek.getAttribute('aria-valuenow'), '125');
  assert.match(seek.getAttribute('aria-valuetext') || '', /of/);
});

test('continue watching: a failing progress clear keeps the card and shows an error', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/movie', provider: 'fakeprovider', url: 'https://example.com/movie', name: 'Test Movie', posterUrl: null, type: 'Movie', hidden: true });
  await fake.api.progress.set('fakeprovider:https://example.com/movie', 300000, 3600000);
  // Simulate a storage write failure on clear.
  const originalClear = fake.api.progress.clear;
  fake.api.progress.clear = async () => { throw new Error('disk full'); };
  window.location.hash = '#/library';
  await flush();
  await flush();
  const cards = doc.querySelectorAll('#library-continue .continue-grid .poster-card');
  assert.equal(cards.length, 1, 'seeded title appears in Continue Watching');
  cards[0].querySelector('.continue-remove').click();
  await flush();
  await flush();
  assert.equal(doc.querySelectorAll('#library-continue .poster-card').length, 1, 'card stays visible so the user can retry');
  assert.match(doc.querySelector('#toast-root').textContent, /Couldn’t remove/, 'an error toast is shown');
  fake.api.progress.clear = originalClear;
});

test('player: unmute at volume 0 restores sound instead of just clearing the mute flag', async () => {
  const { window } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  const video = doc.querySelector('#player-video');
  const slider = doc.querySelector('#pc-volume');
  // Drive the slider to zero through the real input handler.
  slider.value = '0';
  slider.dispatchEvent(new window.Event('input', { bubbles: true }));
  await flush();
  assert.equal(video.volume, 0, 'slider is at zero');
  const muteBtn = doc.querySelector('#pc-mute');
  assert.match(muteBtn.title, /Unmute/, 'button offers Unmute at volume 0');
  muteBtn.click();
  await flush();
  assert.ok(video.volume > 0, `sound is restored (volume ${video.volume}), not stuck at zero`);
  assert.equal(video.muted, false, 'the mute flag is cleared');
});

test('player: closing at a sub-3s position clears a stale resume record', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const key = 'fakeprovider:https://example.com/movie';
  await fake.api.progress.set(key, 45 * 60 * 1000, 3600 * 1000); // 45 minutes in
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  const video = doc.querySelector('#player-video');
  Object.defineProperty(video, 'duration', { value: 3600, configurable: true });
  Object.defineProperty(video, 'currentTime', { value: 1, configurable: true, writable: true }); // seeked to the start
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await flush();
  await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'player closed');
  assert.equal(await fake.api.progress.get(key), null, 'stale 45-minute record cleared — reopening starts from the beginning');
});

test('downloads: a finished .mkv with AC3 plays through the ffmpeg sidecar, not raw <video>', async () => {
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 5400, audioCodec: 'ac3', videoCodec: 'h264' } });
  const doc = window.document;
  await fake.api.downloads.enqueue({ url: 'https://cdn.example.com/movie.mkv', name: 'Black Phone 2 (2025).mkv' });
  const jobs = fake.api.downloads.__getJobs;
  jobs[0].status = 'done';
  jobs[0].filePath = '/tmp/cinelab-downloads/Black Phone 2 (2025).mkv';
  jobs[0].receivedBytes = 12345;
  window.location.hash = '#/downloads';
  await flush();
  await flush();
  const playBtn = doc.querySelector('.download-row button[title="Play"]');
  assert.ok(playBtn, 'finished MKV row carries a Play button');
  playBtn.click();
  await flush();
  await flush();
  await flush();
  assert.equal(fake.calls.transcodeProbeCalls >= 1, true, 'the local file was probed');
  assert.equal(fake.calls.transcodeUrlCalls.length, 1, 'the sidecar was asked for the stream');
  assert.equal(fake.calls.transcodeUrlCalls[0].url, '/tmp/cinelab-downloads/Black Phone 2 (2025).mkv', 'the ffmpeg input is the local path, not an http URL');
  assert.equal(fake.calls.transcodeUrlCalls[0].ss, 0);
  assert.match(doc.querySelector('#pc-engine').textContent, /ffmpeg/i);
  assert.match(doc.querySelector('#player-video').src, /transcode\?u=/, 'video element sources the sidecar stream');
});

test('downloads: a finished h264/aac .mp4 stays native (/local), no sidecar spawn', async () => {
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 5400, audioCodec: 'aac', videoCodec: 'h264' } });
  const doc = window.document;
  await fake.api.downloads.enqueue({ url: 'https://cdn.example.com/clean.mp4', name: 'clean.mp4' });
  const jobs = fake.api.downloads.__getJobs;
  jobs[0].status = 'done';
  jobs[0].filePath = '/tmp/cinelab-downloads/clean.mp4';
  jobs[0].receivedBytes = 12345;
  window.location.hash = '#/downloads';
  await flush();
  await flush();
  doc.querySelector('.download-row button[title="Play"]').click();
  await flush();
  await flush();
  assert.equal(fake.calls.transcodeUrlCalls.length, 0, 'clean MP4 plays natively — no sidecar');
  assert.match(doc.querySelector('#player-video').src, /^http:\/\/127\.0\.0\.1:1\/local\?/);
});

test('downloads: a finished .mkv without the sidecar still falls back to native playback', async () => {
  const { window, fake } = await boot({ ffmpeg: false });
  const doc = window.document;
  await fake.api.downloads.enqueue({ url: 'https://cdn.example.com/movie.mkv', name: 'movie.mkv' });
  const jobs = fake.api.downloads.__getJobs;
  jobs[0].status = 'done';
  jobs[0].filePath = '/tmp/cinelab-downloads/movie.mkv';
  jobs[0].receivedBytes = 12345;
  window.location.hash = '#/downloads';
  await flush();
  await flush();
  doc.querySelector('.download-row button[title="Play"]').click();
  await flush();
  await flush();
  assert.equal(fake.calls.transcodeUrlCalls.length, 0, 'no sidecar available — native path');
  assert.match(doc.querySelector('#player-video').src, /^http:\/\/127\.0\.0\.1:1\/local\?/);
});

/* ─────────────── Regression coverage for the updater deep-review bugs ─────────────── */

test('bug 2: update:error while the download prompt is open re-renders it as a failure with an installer link', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  assert.equal(typeof fake.updateHandlers.available, 'function');
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
  await flush();
  assert.equal(typeof fake.updateHandlers.error, 'function', 'renderer subscribed to update:error');
  fake.updateHandlers.error({ message: 'net::ERR_CONNECTION_RESET' });
  await flush();
  const modal = doc.querySelector('#modal-root');
  assert.equal(modal.hidden, false, 'prompt stays open, now showing the failure');
  assert.match(modal.textContent, /Update failed/);
  assert.match(modal.textContent, /ERR_CONNECTION_RESET/);
  const dl = [...modal.querySelectorAll('button')].find((b) => /Download installer/.test(b.textContent));
  assert.ok(dl, 'installer link offered');
  dl.click();
  await flush();
  assert.ok(fake.calls.openExternalUrls.some((u) => /github\.com/.test(u)), 'opens the releases page');
});

test('bug 2: update:error with no prompt open surfaces as a toast, not a silent stuck state', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  for (let i = 0; i < 6 && !fake.updateHandlers.error; i += 1) await flush();
  assert.equal(typeof fake.updateHandlers.error, 'function');
  fake.updateHandlers.error({ message: 'latest.yml missing' });
  await flush();
  const toasts = doc.querySelector('#toast-root');
  assert.match(toasts.textContent, /latest\.yml missing/);
});

test('bug 4: an update prompt does not destroy an open confirm dialog — it waits, then shows', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/keepme', url: 'https://example.com/keepme', type: 'Movie', title: 'Keep Me', provider: 'fakeprovider', addedAt: Date.now() });
  window.location.hash = '#/library';
  await flush();
  const clear = doc.querySelector('#library-clear');
  clear.click();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'confirm dialog open');
  const confirmText = root.textContent;
  assert.ok(!/Update available/.test(confirmText), 'update prompt not open yet');
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
  await flush();
  await flush();
  assert.equal(root.hidden, false, 'modal still open');
  assert.equal(root.textContent, confirmText, 'the open confirm dialog is untouched — its promise was not abandoned');
  // Close the confirm dialog; the queued update prompt must appear
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await flush();
  await flush();
  assert.equal(root.hidden, false, 'queued update prompt shown after the confirm closed');
  assert.match(root.textContent, /Update available/);
  assert.match(root.textContent, /1\.0\.99/);
});

test('bug 7: closing the downloading prompt does not throw out of the modal close path', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  const consoleErrors = [];
  const originalError = console.error;
  console.error = (...args) => { consoleErrors.push(args.map(String).join(' ')); };
  try {
    for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
    fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
    await flush();
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await flush();
    await flush();
    assert.equal(doc.querySelector('#modal-root').hidden, true, 'prompt closed on Escape');
    assert.equal(consoleErrors.filter((m) => /promptSink|ReferenceError|onclose failed/i.test(m)).length, 0, 'no swallowed error from the close path');
  } finally {
    console.error = originalError;
  }
});

/* ─────────── Follow-up review fixes: queued prompts vs skip / failure ─────────── */

test('follow-up 1: a ready event after skipping the version never surfaces the ready prompt', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  // Main-process state after the skip: nothing downloading, nothing downloaded
  fake.api.updatesGetState = async () => ({ available: null, downloaded: null, current: '1.0.0-test', url: 'https://example.com/r', canSelfUpdate: true });
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false);
  assert.match(root.textContent, /Update available/);
  assert.equal(typeof fake.updateHandlers.ready, 'function');
  const skip = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Skip this version');
  assert.ok(skip, 'skip action offered');
  skip.click();
  await flush();
  assert.equal(fake.calls.skippedUpdate, '1.0.99');
  // The download lands AFTER the skip — the version was declined, so nothing may pop up.
  fake.updateHandlers.ready({ version: '1.0.99', canSelfUpdate: true, current: '1.0.0-test', url: 'https://example.com/r' });
  for (let i = 0; i < 6; i += 1) await flush();
  assert.equal(root.hidden, true, 'nothing skipped is shown');
  assert.doesNotMatch(root.textContent, /Update ready to install/);
});

test('update:ready landing after the download prompt was closed shows the ready prompt directly', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  // Main-process state: download actually finished and is waiting
  fake.api.updatesGetState = async () => ({ available: null, downloaded: { version: '1.0.99' }, current: '1.0.0-test', url: 'https://example.com/r', canSelfUpdate: true });
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true });
  await flush();
  // User closes the download prompt BEFORE the ready event lands — the transition path
  // is unavailable then, so the ready event must surface the prompt on its own.
  const got = [...doc.querySelector('#modal-root').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Got it');
  got.click();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, true, 'download prompt closed');
  fake.updateHandlers.ready({ version: '1.0.99', canSelfUpdate: true, current: '1.0.0-test', url: 'https://example.com/r' });
  for (let i = 0; i < 6; i += 1) await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'ready prompt shown on its own');
  assert.match(root.textContent, /Update ready to install/);
  assert.match(root.textContent, /1\.0\.99/);
});

test('follow-up 2: a queued download prompt is dropped when the download fails; failure stays actionable', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.updatesGetState = async () => ({ available: null, downloaded: null, current: '1.0.0-test', url: 'https://example.com/r', canSelfUpdate: true });
  // Open a confirm dialog first so the available prompt gets queued behind it
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/keepme2', url: 'https://example.com/keepme2', type: 'Movie', title: 'Keep Me', provider: 'fakeprovider', addedAt: Date.now() });
  window.location.hash = '#/library';
  await flush();
  doc.querySelector('#library-clear').click();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, false, 'confirm dialog open');
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true }); // queued behind the dialog
  await flush();
  assert.equal(typeof fake.updateHandlers.error, 'function');
  fake.updateHandlers.error({ message: 'net::ERR_CONNECTION_RESET' }); // download fails while dialog is open
  await flush();
  // The stale "downloading" prompt must not appear when the dialog closes
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await flush();
  await flush();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, true, 'no stale download prompt after the failure');
  assert.doesNotMatch(root.textContent, /Downloading in the background/);
  // …and the failure is still actionable (installer link), not a bare dismiss
  const toasts = doc.querySelector('#toast-root');
  assert.match(toasts.textContent, /ERR_CONNECTION_RESET/);
  assert.match(toasts.textContent, /Download installer/);
});

/* ─────── Follow-up review round 2: manual prompts + prompt dedupe ─────── */

test('follow-up r2 issue 1: a queued manual (non-self-update) prompt shows after the dialog closes', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  // Platform without self-update: nothing is ever downloaded, the release page is the install path
  fake.api.updatesGetState = async () => ({ available: { version: '1.0.99' }, downloaded: null, current: '1.0.0-test', url: 'https://example.com/release', canSelfUpdate: false });
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/keepme3', url: 'https://example.com/keepme3', type: 'Movie', title: 'Keep Me', provider: 'fakeprovider', addedAt: Date.now() });
  window.location.hash = '#/library';
  await flush();
  doc.querySelector('#library-clear').click();
  await flush();
  assert.equal(doc.querySelector('#modal-root').hidden, false, 'confirm dialog open');
  for (let i = 0; i < 6 && !fake.updateHandlers.ready; i += 1) await flush();
  fake.updateHandlers.ready({ version: '1.0.99', canSelfUpdate: false, current: '1.0.0-test', url: 'https://example.com/release' }); // queued behind the dialog
  await flush();
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await flush();
  await flush();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'manual-update prompt is shown once the dialog closes');
  assert.match(root.textContent, /Update available/);
  assert.match(root.textContent, /1\.0\.99/);
  assert.match(root.textContent, /Download/);
});

test('follow-up r2 issue 2: one download behind another dialog produces exactly one ready prompt', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  fake.api.updatesGetState = async () => ({ available: null, downloaded: { version: '1.0.99' }, current: '1.0.0-test', url: 'https://example.com/r', canSelfUpdate: true });
  await fake.api.library.upsert({ key: 'fakeprovider:https://example.com/keepme4', url: 'https://example.com/keepme4', type: 'Movie', title: 'Keep Me', provider: 'fakeprovider', addedAt: Date.now() });
  window.location.hash = '#/library';
  await flush();
  doc.querySelector('#library-clear').click();
  await flush();
  for (let i = 0; i < 6 && !fake.updateHandlers.available; i += 1) await flush();
  fake.updateHandlers.available({ version: '1.0.99', canSelfUpdate: true }); // queued #1
  fake.updateHandlers.ready({ version: '1.0.99', canSelfUpdate: true, current: '1.0.0-test', url: 'https://example.com/r' }); // queued #2
  await flush();
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await flush();
  await flush();
  await flush();
  const root = doc.querySelector('#modal-root');
  assert.equal(root.hidden, false, 'exactly one prompt shows');
  assert.match(root.textContent, /Update ready to install/);
  // Dismiss it — the duplicate must NOT appear behind it
  const later = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Later');
  later.click();
  await flush();
  await flush();
  assert.equal(root.hidden, true, 'no second ready prompt after dismissing the first');
});

/* ─────────── bug-fix round: skip segments & failure feedback ─────────── */

test('movie Play: skip segments load for movies and mediaType/year/title are sent to the main process', async () => {
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'aac', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv', skipIntroOutro: true });
  const doc = window.document;
  let skipArgs = null;
  fake.api.skip.segments = async (payload) => { skipArgs = payload; return [{ start: 3600, end: 3660, type: 'intro' }]; };
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
  await flush();
  await flush();
  const video = doc.querySelector('#player-video');
  // jsdom reports duration NaN — the app waits for loadedmetadata before fetching
  assert.equal(skipArgs, null, 'segments not fetched before metadata is known');
  video.dispatchEvent(new window.Event('loadedmetadata'));
  await flush();
  assert.ok(skipArgs, 'segments were requested');
  assert.equal(skipArgs.title, 'Test Movie');
  assert.equal(skipArgs.season, 1, 'movie resolves with season default');
  assert.equal(skipArgs.mediaType, 'movie');
  assert.equal(skipArgs.year, 2024);
  assert.equal(doc.querySelector('#pc-skip').hidden, true, 'skip button only appears inside a segment');
});

test('skip button and #pc-skip click work on transcoded streams (absolute timeline)', async () => {
  const { window, fake } = await boot({ ffmpeg: true, probe: { durationSec: 7200, audioCodec: 'eac3', videoCodec: 'h264' }, linkUrl: 'https://cdn.example.com/video.mkv', skipIntroOutro: true });
  const doc = window.document;
  fake.api.skip.segments = async () => [{ start: 3600, end: 3660, type: 'intro' }];
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
  await flush();
  const playButtons = [...doc.querySelectorAll('#screen-detail button')].filter((b) => /play/i.test(b.textContent));
  playButtons[0].click();
  await flush();
  await flush();
  await flush();
  const video = doc.querySelector('#player-video');
  video.dispatchEvent(new window.Event('loadedmetadata'));
  await flush();
  // Seek to 1 h into the film — the ffmpeg sidecar restarts with -ss 3600
  const seek = doc.querySelector('#seek');
  seek.getBoundingClientRect = () => ({ left: 0, right: 800, top: 0, bottom: 22, width: 800, height: 22, x: 0, y: 0, toJSON() { return {}; } });
  seek.setPointerCapture = () => {};
  seek.dispatchEvent(new window.MouseEvent('pointerdown', { clientX: 400, bubbles: true }));
  await flush();
  await flush();
  await flush();
  const calls = fake.calls.transcodeUrlCalls;
  assert.equal(calls[calls.length - 1].ss, 3600, 'restart issued for the absolute offset');
  // The sidecar stream now starts at 3600 — video.currentTime is LOCAL to the stream
  video.currentTime = 5; // 3605 absolute
  video.dispatchEvent(new window.Event('timeupdate'));
  await flush();
  const skipBtn = doc.querySelector('#pc-skip');
  assert.equal(skipBtn.hidden, false, 'skip button appears at the absolute position inside the segment');
  assert.equal(skipBtn.textContent, 'Skip intro');
  // Clicking Skip seeks the sidecar to the segment end (3660), not to 60
  skipBtn.click();
  await flush();
  await flush();
  assert.equal(fake.calls.transcodeUrlCalls[fake.calls.transcodeUrlCalls.length - 1].ss, 3660, 'skip used the absolute end of the segment');
});

test('no playable streams on every source: toast names the tried providers and Retry re-resolves', async () => {
  const { window, fake } = await boot({ withSecondProvider: true, links: [] });
  const doc = window.document;
  const originalSearch = fake.api.bridge.search;
  fake.api.bridge.search = async (query, provider, page) => ({
    provider, query, page, hasNext: false,
    items: provider === 'fakeprovider'
      ? [{ name: 'Moonrise Kingdom', url: 'https://example.com/moonrise-a', type: 'Movie', posterUrl: null, year: 2012 }]
      : [{ name: 'Moonrise Kingdom (2012)', url: 'https://example.com/moonrise-b', type: 'Movie', posterUrl: null, year: 2012 }],
  });
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'moonrise';
  doc.querySelector('#search-go').click();
  await flush();
  const merged = [...doc.querySelectorAll('#search-results .poster-card')].find((c) => c.querySelector('.sources-chip'));
  assert.ok(merged, 'merged two-source card rendered');
  merged.click();
  await flush();
  const playBtn = () => [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn().click();
  await flush();
  await flush();
  await flush();
  // The first provider failed with empty links → app fell back to the sibling
  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'no player yet — first source empty');
  playBtn().click(); // the sibling provider is what the detail now shows
  await flush();
  await flush();
  await flush();
  const failureToast = [...doc.querySelectorAll('#toast-root .toast')].find((t) => /No playable streams found/.test(t.textContent));
  assert.ok(failureToast, 'failure toast shown');
  assert.match(failureToast.textContent, /fakeprovider/, 'first provider named');
  assert.match(failureToast.textContent, /fakeprovider2/, 'second provider named');
  const retryBtn = [...failureToast.querySelectorAll('button')].find((b) => /Retry/.test(b.textContent));
  assert.ok(retryBtn, 'Retry action offered');
  // Fix the provider, press Retry — resolution re-runs and the player opens
  const callsBefore = fake.calls.loadLinks;
  fake.api.bridge.loadLinks = async (provider, data, episode) => {
    fake.calls.loadLinks += 1;
    return {
      links: [{ source: 'TestHost', name: 'Test host', url: 'https://cdn.example.com/video.m3u8', referer: null, quality: 720, headers: {}, type: 'M3U8', isM3u8: true, isDash: false, audioTracks: [] }],
      subtitles: [],
    };
  };
  retryBtn.click();
  await flush();
  await flush();
  await flush();
  assert.ok(fake.calls.loadLinks > callsBefore, 'Retry re-resolved links');
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'player opened after Retry');
  fake.api.bridge.search = originalSearch;
});

/* ═══════════ pre-roll intro ═══════════ */

function detailHashForMovie() {
  return `#/detail/fakeprovider/${encodeURIComponent('https://example.com/movie')}`;
}

async function playMovie(window) {
  const doc = window.document;
  window.location.hash = detailHashForMovie();
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  playBtn.click();
  await flush();
}

test('pre-roll intro shows on a fresh start and defers main playback until Skip', async () => {
  const { window } = await boot({
    prepareWindow(w) {
      const origPlay = w.HTMLMediaElement.prototype.play;
      w.__playLog = [];
      w.HTMLMediaElement.prototype.play = function play() {
        w.__playLog.push(this.id || this.tagName);
        return origPlay.call(this);
      };
    },
  });
  await playMovie(window);
  const doc = window.document;
  const preroll = doc.querySelector('#preroll');
  assert.equal(preroll.hidden, false, 'intro is visible on a fresh start');
  assert.equal(doc.querySelector('#preroll-video').muted, false, 'intro plays unmuted (start is user-gesture initiated)');
  assert.equal(doc.querySelector('#preroll-video').getAttribute('src'), 'assets/cinelab_intro.mp4');
  assert.ok(window.__playLog.includes('preroll-video'), 'intro video plays');
  assert.ok(!window.__playLog.includes('player-video'), 'main player is deferred behind the intro');
  // Clicking anywhere on the intro skips it and releases the main player
  preroll.click();
  assert.equal(preroll.hidden, true, 'clicking the intro skips it');
  assert.ok(window.__playLog.includes('player-video'), 'main player starts after the intro ends');
});

test('pre-roll intro is dismissed with the Skip button', async () => {
  const { window } = await boot();
  await playMovie(window);
  const doc = window.document;
  assert.equal(doc.querySelector('#preroll').hidden, false);
  doc.querySelector('#preroll-skip').click();
  assert.equal(doc.querySelector('#preroll').hidden, true, 'Skip button hides the intro');
});

test('pre-roll intro is dismissed with the Escape key', async () => {
  const { window } = await boot();
  await playMovie(window);
  const doc = window.document;
  assert.equal(doc.querySelector('#preroll').hidden, false);
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(doc.querySelector('#preroll').hidden, true, 'Escape skips the intro');
});

test('pre-roll intro does NOT play when resuming a saved position', async () => {
  const { window } = await boot({
    initialProgress: {
      'fakeprovider:https://example.com/movie': { positionMs: 300000, durationMs: 7200000, at: Date.now() },
    },
  });
  await playMovie(window);
  assert.equal(window.document.querySelector('#preroll').hidden, true, 'resume > 0 shows no intro');
});

test('pre-roll intro does NOT play when the Settings toggle is off', async () => {
  const { window } = await boot({ playPreRollIntro: false });
  await playMovie(window);
  assert.equal(window.document.querySelector('#preroll').hidden, true, 'toggle off skips the intro');
});

test('pre-roll intro does NOT play for auto-played next episodes', async () => {
  const { window, fake } = await boot();
  const doc = window.document;
  window.location.hash = `#/detail/fakeprovider/${encodeURIComponent('https://example.com/series')}`;
  await flush();
  const epButtons = doc.querySelectorAll('.episode-btn');
  assert.equal(epButtons.length, 2, 'episodes render');
  epButtons[0].click();
  await flush();
  assert.equal(doc.querySelector('#preroll').hidden, false, 'fresh episode start shows the intro');
  // Dismiss the intro so the video element is controllable, then simulate the episode ending
  doc.querySelector('#preroll-skip').click();
  const videoEl = doc.querySelector('#player-video');
  videoEl.dispatchEvent(new window.Event('ended'));
  await flush();
  const played = fake.calls.lastEpisode && (fake.calls.lastEpisode.episode ?? fake.calls.lastEpisode);
  assert.equal(String(played), '2', 'autoplay advanced to episode 2');
  assert.equal(doc.querySelector('#preroll').hidden, true, 'auto-played next episode shows no intro');
});

test('pre-roll retries muted once when unmuted autoplay is rejected', async () => {
  const { window } = await boot({
    prepareWindow(w) {
      const attempts = [];
      w.__introAttempts = attempts;
      w.HTMLMediaElement.prototype.play = function play() {
        if (this.id === 'preroll-video') {
          attempts.push({ muted: this.muted });
          if (!this.muted) return Promise.reject(new Error('autoplay not allowed'));
          return Promise.resolve(); // muted retry succeeds
        }
        return Promise.resolve();
      };
    },
  });
  await playMovie(window);
  const doc = window.document;
  assert.equal(doc.querySelector('#preroll').hidden, false, 'intro stays up after a successful muted retry');
  assert.equal(doc.querySelector('#preroll-video').muted, true, 'fell back to muted playback');
  assert.deepEqual(window.__introAttempts.map((a) => a.muted), [false, true], 'unmuted attempt followed by exactly one muted retry');
});

test('pre-roll tears down silently when both unmuted and muted play are rejected', async () => {
  const { window } = await boot({
    prepareWindow(w) {
      const attempts = [];
      w.__introAttempts = attempts;
      w.__playerPlays = 0;
      w.HTMLMediaElement.prototype.play = function play() {
        if (this.id === 'preroll-video') { attempts.push({ muted: this.muted }); return Promise.reject(new Error('autoplay not allowed')); }
        w.__playerPlays += 1;
        return Promise.resolve();
      };
    },
  });
  await playMovie(window);
  const doc = window.document;
  assert.equal(doc.querySelector('#preroll').hidden, true, 'intro torn down after two rejections — content proceeds');
  assert.deepEqual(window.__introAttempts.map((a) => a.muted), [false, true], 'one unmuted attempt + one muted retry, no more');
  assert.ok(window.__playerPlays >= 1, 'main content started without waiting for the intro');
});

test('source fallback continues past a provider whose bridge:load throws (plugin returned null) and plays the next source', async () => {
  const { window, fake } = await boot({ withSecondProvider: true, withThirdProvider: true });
  const doc = window.document;
  const sharedUrl = (p) => (p === 'fakeprovider' ? 'https://a.example.com/shared'
    : p === 'fakeprovider2' ? 'https://b.example.com/shared' : 'https://c.example.com/shared');
  fake.api.bridge.search = async (query, provider, page) => ({
    provider, query, page, hasNext: false,
    items: [{ name: 'Shared Movie', url: sharedUrl(provider), type: 'Movie', posterUrl: null }],
  });
  const movieFor = (url) => ({
    name: 'Shared Movie', url, type: 'Movie', posterUrl: null, year: 2024, duration: 120,
    kind: 'movie', dataUrl: `${url}/data`,
  });
  fake.api.bridge.load = async (provider, url) => {
    (fake.calls.loadsByProvider[provider] ??= []).push(url);
    fake.calls.load += 1;
    if (provider === 'fakeprovider2') {
      throw new Error(`Error invoking remote method 'bridge:load': Error: plugin returned null for load('fakeprovider2', '${url}')`);
    }
    return movieFor(url);
  };
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'Shared Movie';
  doc.querySelector('#search-go').click();
  await flush();
  const cards = doc.querySelectorAll('#search-results .poster-card');
  assert.equal(cards.length, 1, 'the same title unifies into one card');
  assert.equal(doc.querySelector('#search-results .sources-chip')?.textContent, '3 sources');
  cards[0].click();
  await flush();
  assert.match(doc.querySelector('#screen-detail').textContent, /Shared Movie/);
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playBtn, 'play button exists');
  playBtn.click();
  await flush();
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'player opened on provider A');
  assert.deepEqual(fake.calls.loadsByProvider.fakeprovider, ['https://a.example.com/shared'], 'provider A loads on Play');

  const video = doc.querySelector('#player-video');
  video.dispatchEvent(new window.Event('error'));
  await flush();
  await flush();
  await flush();

  assert.deepEqual(fake.calls.loadsByProvider.fakeprovider2, ['https://b.example.com/shared'], 'provider B was attempted and its error drove the fallback');
  assert.deepEqual(fake.calls.loadsByProvider.fakeprovider3, ['https://c.example.com/shared'], 'the fallback continued past B to provider C');
  assert.equal(doc.querySelector('#player-overlay').hidden, false, 'stayed inside the player');
  const toastText = $toastRootText(doc);
  assert.match(toastText, /Playing from FakeProvider Three/, 'the winning source is announced');
  assert.match(toastText, /plugin returned null for load/, 'the underlying cause is shown, cleaned');
  assert.doesNotMatch(toastText, /failed on every source/, 'no exhaustion message while a working source exists');
  assert.doesNotMatch(toastText, /Error invoking remote method/, 'the Electron IPC wrapper never leaks');
  assert.doesNotMatch(toastText, /https?:\/\//, 'upstream URLs never reach the UI');
  const failed = fake.calls.recordArgs.filter((r) => r && r.ok === false).map((r) => r.provider);
  assert.ok(failed.includes('fakeprovider') && failed.includes('fakeprovider2'), 'A and B recorded as failed in sourceHealth');
  assert.ok(!failed.includes('fakeprovider3'), 'the successful source is not marked as failed');
  // The "Switching to …" status toasts are dismissed, not stacked under the outcome toast.
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(doc.querySelectorAll('#toast-root .toast-loading').length, 0, 'switch status toasts are cleared after settling');
});

test('when every candidate fails the app reports all of them by clean name and does not leak the resume hand-off', async () => {
  const { window, fake } = await boot({ withSecondProvider: true, withThirdProvider: true });
  const doc = window.document;
  const sharedUrl = (p) => (p === 'fakeprovider' ? 'https://a.example.com/shared'
    : p === 'fakeprovider2' ? 'https://b.example.com/shared' : 'https://c.example.com/shared');
  fake.api.bridge.search = async (query, provider, page) => ({
    provider, query, page, hasNext: false,
    items: [{ name: 'Shared Movie', url: sharedUrl(provider), type: 'Movie', posterUrl: null }],
  });
  const movieFor = (url) => ({
    name: 'Shared Movie', url, type: 'Movie', posterUrl: null, year: 2024, duration: 120,
    kind: 'movie', dataUrl: `${url}/data`,
  });
  fake.api.bridge.load = async (provider, url) => {
    (fake.calls.loadsByProvider[provider] ??= []).push(url);
    fake.calls.load += 1;
    if (provider === 'fakeprovider2') {
      throw new Error(`Error invoking remote method 'bridge:load': Error: plugin returned null for load('fakeprovider2', '${url}')`);
    }
    if (provider === 'fakeprovider3') return null; // bridge.load answered null — the "no data" shape
    return movieFor(url);
  };
  window.location.hash = '#/search';
  await flush();
  doc.querySelector('#search-input').value = 'Shared Movie';
  doc.querySelector('#search-go').click();
  await flush();
  const cards = doc.querySelectorAll('#search-results .poster-card');
  assert.equal(cards.length, 1, 'the same title unifies into one card');
  cards[0].click();
  await flush();
  const playBtn = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playBtn, 'play button exists');
  playBtn.click();
  await flush();

  const video = doc.querySelector('#player-video');
  video.dispatchEvent(new window.Event('error'));
  await flush();
  await flush();
  await flush();

  assert.equal(doc.querySelector('#player-overlay').hidden, true, 'the player closed after exhaustion');
  assert.deepEqual(fake.calls.loadsByProvider.fakeprovider2, ['https://b.example.com/shared'], 'candidate B was attempted');
  assert.deepEqual(fake.calls.loadsByProvider.fakeprovider3, ['https://c.example.com/shared'], 'candidate C was attempted too');
  const failed = fake.calls.recordArgs.filter((r) => r && r.ok === false).map((r) => r.provider);
  for (const p of ['fakeprovider', 'fakeprovider2', 'fakeprovider3']) {
    assert.ok(failed.includes(p), `${p} is marked tried-and-failed in sourceHealth`);
  }
  const toastText = $toastRootText(doc);
  assert.match(toastText, /This stream failed on every source \(FakeProvider, FakeProvider Two, FakeProvider Three\) — choose a source\./, 'the exhaustion message names every failed provider');
  assert.doesNotMatch(toastText, /Error invoking remote method/, 'the Electron IPC wrapper never leaks');
  assert.doesNotMatch(toastText, /https?:\/\//, 'upstream URLs never reach the UI');
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(doc.querySelectorAll('#toast-root .toast-loading').length, 0, 'switch status toasts are cleared after settling');

  // A fresh, unrelated play must NOT inherit a stale resume hand-off (retry one-shot) from the dead fallback.
  const playAgain = [...doc.querySelectorAll('#screen-detail button')].find((b) => /Play/.test(b.textContent));
  assert.ok(playAgain, 'play button is back after close');
  playAgain.click();
  await flush();
  await flush();
  assert.equal(doc.querySelector('#preroll').hidden, false, 'pre-roll intro is offered on a fresh start — no stale one-shot leaked');
});
