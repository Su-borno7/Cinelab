'use strict';
/**
 * Cinelab — preload bridge. Exposes a narrow, explicit API to the renderer.
 * No Node primitives leak into the page.
 */
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);
const subscribe = (channel) => (callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('cinelab', {
  appInfo: () => invoke('app:info'),
  checkForUpdates: () => invoke('updates:check'),
  updatesInstall: () => invoke('updates:install'),
  updatesSkip: (version) => invoke('updates:skip', version),
  onUpdateAvailable: subscribe('update:available'),
  onUpdateReady: subscribe('update:ready'),
  onUpdateProgress: subscribe('update:progress'),
  onUpdateError: subscribe('update:error'),
  updatesGetState: () => invoke('updates:get-state'),
  subtitlePickFile: () => invoke('subtitle:pickFile'),
  openSubtitlesSearch: (params) => invoke('opensubtitles:search', params),
  openSubtitlesDownload: (params) => invoke('opensubtitles:download', params),
  undoJsdelivrAutoSwitch: () => invoke('extensions:undoReachabilitySwitch'),
  backup: { import: () => invoke('backup:import') },
  openExternal: (url) => invoke('app:openExternal', url),
  showItemInFolder: (target) => invoke('app:showItemInFolder', target),
  openPath: (target) => invoke('app:openPath', target),
  pickDownloadDir: () => invoke('app:pickDownloadDir'),

  window: {
    minimize: () => invoke('window:minimize'),
    toggleMaximize: () => invoke('window:toggleMaximize'),
    close: () => invoke('window:close'),
    isMaximized: () => invoke('window:isMaximized'),
    focusApp: () => invoke('window:focusApp'),
    onMaximizedChanged: subscribe('window:maximized'),
  },

  sourceHealth: {
    getAll: () => invoke('sourceHealth:getAll'),
    record: (payload) => invoke('sourceHealth:record', payload),
    getLastWorking: (cacheKey) => invoke('sourceLastWorking:get', cacheKey),
    setLastWorking: (cacheKey, provider) => invoke('sourceLastWorking:set', cacheKey, provider),
  },

  settings: {
    get: () => invoke('settings:get'),
    set: (patch) => invoke('settings:set', patch),
  },

  tmdb: {
    status: () => invoke('tmdb:status'),
    list: (payload) => invoke('tmdb:list', payload),
    genres: (payload) => invoke('tmdb:genres', payload),
    discover: (payload) => invoke('tmdb:discover', payload),
    search: (payload) => invoke('tmdb:search', payload),
    resolve: (payload) => invoke('tmdb:resolve', payload),
  },

  skip: {
    segments: (payload) => invoke('skip:segments', payload),
  },

  trakt: {
    status: () => invoke('trakt:status'),
    signIn: () => invoke('trakt:signIn'),
    signOut: () => invoke('trakt:signOut'),
    scrobble: (payload) => invoke('trakt:scrobble', payload),
    onChanged: subscribe('trakt:changed'),
  },

  repos: {
    list: () => invoke('repos:list'),
    add: (url) => invoke('repos:add', url),
    remove: (url) => invoke('repos:remove', url),
    setEnabled: (url, enabled) => invoke('repos:setEnabled', url, enabled),
    catalog: () => invoke('repos:catalog'),
    addAll: () => invoke('repos:addAll'),
    availablePlugins: (opts) => invoke('repos:availablePlugins', opts),
  },

  plugins: {
    list: () => invoke('plugins:listInstalled'),
    install: (plugin, repoUrl) => invoke('plugins:install', plugin, repoUrl),
    uninstall: (id) => invoke('plugins:uninstall', id),
    setEnabled: (id, enabled) => invoke('plugins:setEnabled', id, enabled),
    update: (id) => invoke('plugins:update', id),
    updateAll: () => invoke('plugins:updateAll'),
    installAll: (repoUrl) => invoke('plugins:installAll', repoUrl),
    installMissing: (repoUrl) => invoke('plugins:installMissing', repoUrl),
    applyToBridge: () => invoke('plugins:applyToBridge'),
    onInstallAllProgress: subscribe('extensions:installAllProgress'),
  },

  onExtensionsChanged: subscribe('extensions:changed'),

  bridge: {
    status: () => invoke('bridge:status'),
    providers: () => invoke('bridge:providers'),
    home: (provider, page) => invoke('bridge:home', provider, page),
    search: (query, provider, page) => invoke('bridge:search', query, provider, page),
    load: (provider, url) => invoke('bridge:load', provider, url),
    loadLinks: (provider, data, episode) => invoke('bridge:loadLinks', provider, data, episode),
  },

  mediaUrl: (target, headers) => invoke('proxy:media', target, headers),
  transcodeAvailable: () => invoke('transcode:available'),
  transcodeProbe: (target, headers) => invoke('transcode:probe', target, headers),
  transcodeUrl: (target, headers, ssSec, opts) => invoke('transcode:url', target, headers, ssSec, opts),
  localMediaUrl: (target) => invoke('proxy:localFile', target),
  onTranscodeDuration: subscribe('transcode:duration'),
  onTranscodeFailed: subscribe('transcode:failed'),

  library: {
    list: () => invoke('library:list'),
    upsert: (entry) => invoke('library:upsert', entry),
    remove: (key) => invoke('library:remove', key),
    clear: () => invoke('library:clear'),
    setLists: (key, lists) => invoke('library:setLists', key, lists),
  },
  collections: {
    list: () => invoke('collections:list'),
    create: (name) => invoke('collections:create', name),
    rename: (id, name) => invoke('collections:rename', id, name),
    remove: (id) => invoke('collections:remove', id),
  },

  progress: {
    get: (key) => invoke('progress:get', key),
    set: (key, positionMs, durationMs) => invoke('progress:set', key, positionMs, durationMs),
    clear: (key) => invoke('progress:clear', key),
    list: () => invoke('progress:list'),
  },

  history: {
    list: () => invoke('history:list'),
    add: (query) => invoke('history:add', query),
    clear: () => invoke('history:clear'),
    remove: (query) => invoke('history:remove', query),
  },

  downloads: {
    list: () => invoke('downloads:list'),
    enqueue: (job) => invoke('downloads:enqueue', job),
    cancel: (id) => invoke('downloads:cancel', id),
    remove: (id, opts) => invoke('downloads:remove', id, opts),
    retry: (id) => invoke('downloads:retry', id),
    onUpdate: subscribe('downloads:update'),
  },
});
