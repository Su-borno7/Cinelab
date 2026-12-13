'use strict';
/**
 * Cinelab — Android backup import (Section 9, stretch).
 *
 * The Cinelab/CloudStream Android app exports backups shaped as:
 *   {
 *     datastore: { _Bool, _Int, _String, _Float, _Long, _StringSet },
 *     settings:  { _Bool, _Int, _String, _Float, _Long, _StringSet },
 *   }
 * Only datastore string entries are considered, and only keys matching the
 * known folders are mapped — everything else is ignored and counted. The
 * settings block is NEVER imported (it carries device/account preferences),
 * and even within datastore any key touching the sensitive denylist is
 * skipped: tokens, sessions, device ids, biometrics, account ids are not
 * restored to the desktop, ever.
 *
 * Key folders (account prefix varies, matched by suffix):
 *   * result_watch_state_data/<id>    → BookmarkedData  (library)
 *   * result_favorites_state_data/<id>→ FavoritesData   (library)
 *   * result_subscribed_state_data/<id>→ SubscribedData (library, "watching")
 *   * search_history/<hash>           → SearchHistoryItem{searchedAt, searchText}
 *   * video_pos_dur/<id>              → PosDur{position, duration} (ms)
 *   * result_resume_watching_2/<parentId> → ResumeWatching{parentId, episodeId, episode, season, updateTime}
 *
 * Progress mapping (best-effort): the episode's pos_dur id links to the
 * resume entry's episodeId; the parent id links the series item (matched
 * against library entries). Movie/show-level progress is written only when
 * the id is resolvable from library entries; everything else is counted as
 * unresolvable, not guessed.
 *
 * All values from the backup are untrusted input: non-object payloads, wrong
 * types or missing required fields are skipped and counted, never asserted.
 */

const SENSITIVE_KEY_PARTS = [
  'token', 'secret', 'password', 'apikey', 'api_key', 'account_ids', 'account_token',
  'biometric', 'nginx_user', 'device', 'session', 'credential', 'subdl_user',
  'open_subtitles_user', 'anilist', 'mal_user', 'mal_token', 'mal_refresh_token',
  'mal_unixtime', 'simkl_token', 'trakt',
];

const HISTORY_CAP = 24;
const FOLDER_PATTERNS = {
  watchStateData: /(?:^|\/)result_watch_state_data\/(\d+)$/,
  favoritesData: /(?:^|\/)result_favorites_state_data\/(\d+)$/,
  subscribedData: /(?:^|\/)result_subscribed_state_data\/(\d+)$/,
  searchHistory: /(?:^|\/)search_history\/[^/]+$/,
  videoPosDur: /(?:^|\/)video_pos_dur\/(\d+)$/,
  resumeWatching: /(?:^|\/)result_resume_watching_2\/(\d+)$/,
};

function isSensitiveKey(key) {
  const lower = String(key).toLowerCase();
  return SENSITIVE_KEY_PARTS.some((part) => lower.includes(part));
}

function countKeys(vars) {
  if (!vars || typeof vars !== 'object') return 0;
  return Object.values(vars).reduce((acc, bucket) => {
    if (bucket && typeof bucket === 'object') return acc + Object.keys(bucket).length;
    return acc;
  }, 0);
}

/** Collect string entries from a datastore/settings block: [{key, value}] */
function stringEntries(vars) {
  const out = [];
  if (!vars || typeof vars !== 'object') return out;
  const bucket = vars._String;
  if (bucket && typeof bucket === 'object') {
    for (const [key, value] of Object.entries(bucket)) {
      if (typeof value === 'string') out.push({ key, value });
    }
  }
  return out;
}

function safeParseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function toFiniteNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function tvTypeToDesktop(type) {
  if (type == null) return null;
  const t = String(type).trim();
  return t ? t : null;
}

/**
 * Parse + plan (pure). Returns:
 *   { ok: true,
 *     library: [ { key, provider, url, name, posterUrl, type, lastTouched } ],
 *     history: [ text... ]           (newest first),
 *     progress: [ { key, positionMs, durationMs, at } ],
 *     stats: { sensitiveSkipped, unknownKeys, settingsKeysIgnored, parseErrors, unresolvableProgress, libraryFromBackup, historyFromBackup } }
 * or { ok: false, message }
 */
function analyzeBackup(input) {
  let parsed = input;
  if (typeof input === 'string') {
    parsed = safeParseJson(input);
    if (!parsed) return { ok: false, message: 'Not valid JSON — pick a Cinelab/CloudStream backup file (CS3_Backup_*.txt).' };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, message: 'Backup file did not contain an object.' };
  }
  const datastore = parsed.datastore;
  if (!datastore || typeof datastore !== 'object') {
    return { ok: false, message: 'No "datastore" block found — this does not look like a Cinelab/CloudStream backup.' };
  }

  const stats = {
    sensitiveSkipped: 0,
    unknownKeys: 0,
    nonStringDatastoreKeys: Math.max(0, countKeys(datastore) - stringEntries(datastore).length),
    settingsKeysIgnored: countKeys(parsed.settings),
    parseErrors: 0,
    unresolvableProgress: 0,
    libraryFromBackup: 0,
    historyFromBackup: 0,
    progressFromBackup: 0,
  };

  const entries = stringEntries(datastore);
  const matchedKeys = new Set();

  const libraryCandidates = []; // {source, data, idFromKey}
  const history = [];
  const posDurById = new Map();
  const resumeByEpisodeId = new Map();

  for (const { key, value } of entries) {
    const matchLibrary = [FOLDER_PATTERNS.watchStateData, FOLDER_PATTERNS.favoritesData, FOLDER_PATTERNS.subscribedData]
      .map((re) => re.exec(key)).find(Boolean);
    if (matchLibrary) {
      matchedKeys.add(key);
      if (isSensitiveKey(key)) { stats.sensitiveSkipped += 1; continue; }
      const data = safeParseJson(value);
      if (!data || typeof data !== 'object') { stats.parseErrors += 1; continue; }
      const name = typeof data.name === 'string' ? data.name.trim() : '';
      const url = typeof data.url === 'string' ? data.url.trim() : '';
      const apiName = typeof data.apiName === 'string' ? data.apiName.trim() : '';
      if (!name || !url || !apiName) { stats.parseErrors += 1; continue; }
      const latestUpdated = toFiniteNumber(data.latestUpdatedTime) ?? toFiniteNumber(data.bookmarkedTime)
        ?? toFiniteNumber(data.favoritesTime) ?? toFiniteNumber(data.subscribedTime);
      libraryCandidates.push({
        idFromKey: Number(matchLibrary[1]),
        data,
        name, url, apiName,
        posterUrl: typeof data.posterUrl === 'string' && data.posterUrl ? data.posterUrl : null,
        type: tvTypeToDesktop(data.type),
        latestUpdatedTime: latestUpdated,
        numericId: toFiniteNumber(data.id),
      });
      continue;
    }

    const matchHistory = FOLDER_PATTERNS.searchHistory.exec(key);
    if (matchHistory) {
      matchedKeys.add(key);
      if (isSensitiveKey(key)) { stats.sensitiveSkipped += 1; continue; }
      const data = safeParseJson(value);
      const text = data && typeof data === 'object' && typeof data.searchText === 'string' ? data.searchText.trim() : '';
      const at = data && typeof data === 'object' ? (toFiniteNumber(data.searchedAt) ?? 0) : 0;
      if (!text) { stats.parseErrors += 1; continue; }
      history.push({ at, text });
      continue;
    }

    const matchPos = FOLDER_PATTERNS.videoPosDur.exec(key);
    if (matchPos) {
      matchedKeys.add(key);
      if (isSensitiveKey(key)) { stats.sensitiveSkipped += 1; continue; }
      const data = safeParseJson(value);
      const position = data && typeof data === 'object' ? toFiniteNumber(data.position) : null;
      const duration = data && typeof data === 'object' ? toFiniteNumber(data.duration) : null;
      if (position == null || duration == null || duration <= 0) { stats.parseErrors += 1; continue; }
      posDurById.set(Number(matchPos[1]), { position: Math.max(0, Math.min(position, duration)), duration });
      continue;
    }

    const matchResume = FOLDER_PATTERNS.resumeWatching.exec(key);
    if (matchResume) {
      matchedKeys.add(key);
      if (isSensitiveKey(key)) { stats.sensitiveSkipped += 1; continue; }
      const data = safeParseJson(value);
      if (!data || typeof data !== 'object') { stats.parseErrors += 1; continue; }
      const parentId = toFiniteNumber(data.parentId);
      const episodeId = toFiniteNumber(data.episodeId);
      const season = toFiniteNumber(data.season);
      const episode = toFiniteNumber(data.episode);
      const at = toFiniteNumber(data.updateTime) ?? 0;
      if (parentId == null) { stats.parseErrors += 1; continue; }
      resumeByEpisodeId.set(episodeId ?? -1, { parentId, season, episode, at });
      continue;
    }

    // Not one of our mapped folders
    stats.unknownKeys += 1;
  }

  // Library: dedup by provider:url (bookmarked first, then favorites, then subscribed)
  const byKey = new Map();
  const idToLibrary = new Map();
  for (const candidate of libraryCandidates) {
    const key = `${candidate.apiName}:${candidate.url}`;
    if (!byKey.has(key)) {
      byKey.set(key, {
        key,
        provider: candidate.apiName,
        url: candidate.url,
        name: candidate.name,
        posterUrl: candidate.posterUrl,
        type: candidate.type,
        lastTouched: candidate.latestUpdatedTime ?? Date.now(),
      });
      if (candidate.numericId != null) idToLibrary.set(candidate.numericId, key);
    } else if (candidate.numericId != null && !idToLibrary.has(candidate.numericId)) {
      idToLibrary.set(candidate.numericId, key);
    }
  }

  // Progress: resume episode id → pos_dur → `${provider}:${parentUrl}::season::episode`
  const progress = [];
  const providerOf = (libKey) => {
    const entry = byKey.get(libKey);
    return entry ? { provider: entry.provider, url: entry.url } : null;
  };
  for (const [episodeId, resume] of resumeByEpisodeId) {
    const parentKey = idToLibrary.get(resume.parentId);
    if (!parentKey) { stats.unresolvableProgress += 1; continue; }
    const pos = episodeId >= 0 ? posDurById.get(episodeId) : null;
    if (!pos) { stats.unresolvableProgress += 1; continue; }
    const parent = providerOf(parentKey);
    const season = resume.season != null ? Math.max(1, resume.season) : 1;
    const episode = resume.episode != null ? resume.episode : 0;
    if (episode <= 0) { stats.unresolvableProgress += 1; continue; }
    progress.push({
      key: `${parent.provider}:${parent.url}::${season}::${episode}`,
      positionMs: Math.round(pos.position),
      durationMs: Math.round(pos.duration),
      at: resume.at || Date.now(),
    });
  }
  // Top-level pos_dur entries whose id IS the item itself (movies, or series as whole)
  for (const [id, pos] of posDurById) {
    const libKey = idToLibrary.get(id);
    if (!libKey) continue; // covered by resume path or unresolvable — do not double count
    if (progress.some((p) => p.key === libKey)) continue;
    progress.push({ key: libKey, positionMs: Math.round(pos.position), durationMs: Math.round(pos.duration), at: Date.now() });
  }

  // History: newest first, dedupe, cap
  history.sort((a, b) => b.at - a.at);
  const seen = new Set();
  const mergedHistory = [];
  for (const item of history) {
    const t = item.text.trim();
    if (!t) continue;
    const norm = t.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    mergedHistory.push(t);
    if (mergedHistory.length >= HISTORY_CAP) break;
  }

  stats.libraryFromBackup = byKey.size;
  stats.historyFromBackup = mergedHistory.length;
  stats.progressFromBackup = progress.length;

  return {
    ok: true,
    library: [...byKey.values()],
    history: mergedHistory,
    progress,
    stats,
  };
}

/**
 * Apply a plan to the desktop stores via a state-like object exposing
 * libraryGet/libraryUpsert, progressSet, historyImport. Returns counters.
 */
function applyImport(state, plan) {
  const summary = {
    library: 0,
    libraryUpdated: 0,
    history: 0,
    progress: 0,
  };
  for (const entry of plan.library) {
    const existed = !!state.libraryGet(entry.key);
    state.libraryUpsert(entry);
    if (existed) summary.libraryUpdated += 1; else summary.library += 1;
  }
  summary.history = state.historyImport(plan.history).length; // total entries after merge
  for (const item of plan.progress) {
    state.progressSet(item.key, item.positionMs, item.durationMs, item.at);
    summary.progress += 1;
  }
  return summary;
}

module.exports = { analyzeBackup, applyImport, HISTORY_CAP };
