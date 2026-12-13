'use strict';
/**
 * Cinelab — unified search (port of the Android SearchUnifier).
 *
 * Merges raw per-provider search results into one card per title. Pure,
 * dependency-free, safe to load in the renderer (defines window.CinelabUnify)
 * and under `node --test` (module.exports).
 *
 * Dedup runs in two stages (mirrors UnifiedSearch.kt):
 *   1. bucket by normalized title + type bucket (live / audio / media);
 *   2. inside a bucket, cluster by year evidence: provider-reported years are
 *      STRONG evidence, a bare trailing 19xx/20xx in the title is WEAK.
 *      - weak joins the matching strong cluster, else the largest strong cluster;
 *      - entries with no year evidence attach to the largest cluster;
 *      - with no strong years at all, weak years form the clusters.
 *
 * IMDb/TMDB ids are deliberately NOT used as cross-repository keys: providers
 * report opaque provider-scoped integers that could merge unrelated titles.
 *
 * Notes / intentional differences to the Android original:
 *   - typeBucket follows Android (live/audio/media), NOT the prompt's
 *     movie/series/anime buckets — Android wins per the review.
 *   - card ids are stable per process (FNV-like 32-bit), not the Android long hash.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.CinelabUnify = mod;
}(typeof self !== 'undefined' ? self : this, function () {

  // ---------------- regexes (ported from UnifiedSearch.kt) ----------------
  const PAREN_OR_BRACKET = /\([^)]*\)|\[[^\]]*\]/g;
  const TRAILING_QUALIFIER = /(?:\s*[-–—|\/\\:]\s*(?:hindi|english|tamil|telugu|malayalam|kannada|marathi|bengali|bangla|punjabi|gujarati|urdu|nepali|sinhala|spanish|french|korean|japanese|chinese|thai|vietnamese|indonesian|dubbed|dual(?: audio)?|multi(?: audio)?|original|sub|subbed|uncut|uncensored|hd|cam|hdcam|camrip|webrip|web dl|web-dl|hdrip|dvdscr)\b.*)+$/i;
  const NON_ALNUM = /[^\p{L}\p{N}\p{M}]+/gu;
  const SPACES = /\s+/g;
  const TRAILING_YEAR = /(?:^|\s|\()((?:19|20)\d{2})\s*\)?$/;

  const FIRST_PAREN = /[([{]/;
  const FIRST_SEPARATOR = /[|•·]/;
  const DUB_TAIL = '480p|576p|720p|1080p|2160p|4k|8k|hdr|hdr10|dv|10bit|webdl|web-dl|webrip|bluray|brrip|bdrip|hdrip|dvdrip|dvd|tvrip|dvdscr|hdcam|hdcamrip|camrip|telesync|ts|x264|x265|h264|h265|hevc|xvid|aac|ac3|dts|dd5\\.1|5\\.1|7\\.1|dubbed|subbed|uhd|dual|multi|audio';
  const DUB_FORMAT_TAG = new RegExp(`(?:^|\\s)(?:dual|multi|audio)\\b(?=(?:\\s+(?:${DUB_TAIL})\\b)|\\s*$)`, 'i');
  const HARD_RELEASE_TAG = new RegExp('(?:^|\\s)(?:480p|576p|720p|1080p|2160p|4k|8k|hdr|hdr10|dv|10bit|webdl|web-dl|webrip|bluray|brrip|bdrip|hdrip|dvdrip|dvd|tvrip|dvdscr|hdcam|hdcamrip|camrip|telesync|ts|x264|x265|h264|h265|hevc|xvid|aac|ac3|dts|dd5\\.1|5\\.1|7\\.1|dubbed|subbed)\\b', 'i');
  const SIZE_TAG = /(?:^|\s)\d+([.,]\d+)?\s?[gm]b\b/i;
  const SEPARATOR_THEN_JUNK = /[-–—|\/\\:]\s*(?:hindi|english|tamil|telugu|malayalam|kannada|marathi|bengali|bangla|punjabi|gujarati|urdu|nepali|sinhala|spanish|french|korean|japanese|chinese|thai|vietnamese|indonesian|german|italian|dubbed|subbed|dual|multi|audio|webdl|web-dl|webrip|bluray|brrip|bdrip|hdrip|dvdrip|dvdscr|hdcam|camrip|uhd|720p|1080p|2160p)\b/i;
  const LEADING_SEPARATORS = ' -–—:,.|/\\';
  const TOKEN_TRIM = ' .-:,()[]{}\'"';

  const WHOLE_WORD_MATCH = 1.0;
  const WORD_PREFIX_MATCH = 0.5;
  const WORD_SUBSTRING_MATCH = 0.2;
  const TYPO_MATCH = 0.65;

  function isMark(ch) {
    return /\p{M}/u.test(ch);
  }

  function trimChars(s, chars) {
    let start = 0; let end = s.length;
    while (start < end && chars.includes(s[start])) start += 1;
    while (end > start && chars.includes(s[end - 1])) end -= 1;
    return s.slice(start, end);
  }

  /** True for digits and letters from every script (mirrors Char.isLetterOrDigit). */
  function isLetterOrDigit(ch) {
    return /[\p{L}\p{N}]/u.test(ch);
  }

  /**
   * Strips combining marks belonging to ASCII-base sequences (Latin diacritics:
   * "Amélie" -> "amelie") while leaving marks attached to non-ASCII bases
   * (Bengali vowel signs / virama, Devanagari matras, ...) intact.
   */
  function stripAsciiDiacritics(lowered) {
    const nfd = lowered.normalize('NFD');
    let out = '';
    let asciiBase = false;
    for (const ch of nfd) {
      if (isLetterOrDigit(ch)) {
        out += ch;
        asciiBase = (ch.codePointAt(0) || 0) < 128;
      } else if (isMark(ch)) {
        if (!asciiBase) out += ch;
      } else {
        out += ch;
        asciiBase = false;
      }
    }
    return out;
  }

  function stripTrailingYear(stage) {
    const trimmed = stage.trim();
    if (!trimmed) return stage;
    if (!TRAILING_YEAR.test(trimmed)) return stage;
    const tokens = trimmed.split(SPACES).filter((t) => t.length > 0);
    if (tokens.length < 2) return stage; // single-word title ("1917", "2012") is never stripped
    return stage.replace(TRAILING_YEAR, ' ');
  }

  function normalizeTitle(raw) {
    const lowered = String(raw ?? '').trim().toLowerCase();
    const stage1 = stripAsciiDiacritics(lowered)
      .replace(PAREN_OR_BRACKET, ' ')
      .replace(TRAILING_QUALIFIER, ' ');
    const stage2 = stripTrailingYear(stage1);
    const normalized = stage2
      .replace(NON_ALNUM, ' ')
      .replace(SPACES, ' ')
      .trim();
    if (normalized) return normalized;
    // Degenerate key ("[REC]", "!!!"): keep the raw alphanumerics so the key
    // stays unique to this title instead of merging everything empty into one bucket.
    const loose = stripAsciiDiacritics(lowered)
      .replace(NON_ALNUM, ' ')
      .replace(SPACES, ' ')
      .trim();
    return loose || lowered.trim();
  }

  /** Weak evidence: a bare trailing 19xx/20xx number in the title, if any. */
  function trailingTitleYear(name) {
    const m = TRAILING_YEAR.exec(String(name ?? '').trim());
    return m ? parseInt(m[1], 10) : null;
  }

  function yearOf(item) {
    if (!item) return null;
    const y = item.year;
    if (y == null) return null;
    const n = typeof y === 'number' ? y : parseInt(String(y), 10);
    if (!Number.isFinite(n) || n < 1800 || n > 2199) return null;
    return Math.trunc(n);
  }

  function typeBucket(type) {
    const t = String(type ?? '').trim().toLowerCase();
    if (t === 'live') return 'live';
    if (t === 'music' || t === 'audiobook' || t === 'audio' || t === 'podcast') return 'audio';
    return 'media';
  }

  /** Coarse bucket key (name + type bucket); the year is handled by clustering in unify(). */
  function displayKeyOf(item) {
    return `d:${normalizeTitle(item.name)}|${typeBucket(item.type)}`;
  }

  /** Last-working-source cache key. Deliberately ignores year/type (details pages do not always know them). */
  function cacheKeyOf(name) {
    return `c:${normalizeTitle(name)}`;
  }

  /** Any year evidence (provider year, else title-embedded) — used for card id synthesis. */
  function keyYearOf(item) {
    return yearOf(item) ?? trailingTitleYear(item.name);
  }

  /** Deterministic 32-bit card id for a bucket + year cluster. */
  function stableCardId(bucketKey, year) {
    let h = 0x6a09e667 | 0;
    const s = String(bucketKey);
    for (let i = 0; i < s.length; i += 1) {
      h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
    }
    h = (Math.imul(h, 31) + (year == null ? -1 : Math.trunc(year))) | 0;
    h ^= h >>> 16;
    return h | 0;
  }

  // ---------------- typo-tolerant relevance (port of relevanceScore) ----------------
  function levDistance(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    const prev = new Array(b.length + 1);
    for (let j = 0; j <= b.length; j += 1) prev[j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      let diag = prev[0];
      prev[0] = i;
      const ai = a.charCodeAt(i - 1);
      for (let j = 1; j <= b.length; j += 1) {
        const tmp = prev[j];
        const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
        let v = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost);
        diag = tmp;
        prev[j] = v;
      }
    }
    return prev[b.length];
  }

  function basicRatio(a, b) {
    const lensum = a.length + b.length;
    if (lensum === 0) return 1.0;
    return (lensum - levDistance(a, b)) / lensum;
  }

  /** Classic sliding-window partial ratio (0..100). */
  function partialRatio(a, b) {
    const s = String(a); const l = String(b);
    if (!s.length) return l.length ? 0 : 100;
    let shorter = s; let longer = l;
    if (s.length > l.length) { shorter = l; longer = s; }
    const w = shorter.length;
    let best = 0;
    for (let i = 0; i + w <= longer.length; i += 1) {
      const r = basicRatio(shorter, longer.substr(i, w));
      if (r >= 0.995) return 100;
      if (r > best) best = r;
    }
    return Math.round(100 * best);
  }

  /**
   * Scores how well queryToken matches a single title token, typo tolerant:
   *   1.0 exact · 0.5 title-token prefix · 0.2 mid-word substring · 0.65 high
   *   Levenshtein similarity · 0 otherwise.
   */
  function tokenScore(queryToken, titleToken) {
    if (queryToken === titleToken) return WHOLE_WORD_MATCH;
    if (queryToken.length >= 4 && titleToken.startsWith(queryToken)) return WORD_PREFIX_MATCH;
    if (queryToken.length >= 4 && titleToken.includes(queryToken)) return WORD_SUBSTRING_MATCH;
    if (queryToken.length >= 4 && titleToken.length >= 4 && partialRatio(queryToken, titleToken) >= 78) {
      return TYPO_MATCH;
    }
    return 0;
  }

  /**
   * Scores how well title matches query; higher wins. Runs on normalized strings
   * so Bengali/Japanese/Arabic queries match the same way Latin ones do.
   */
  function relevanceScore(query, title) {
    const nq = normalizeTitle(query);
    const nt = normalizeTitle(title);
    if (!nq || !nt) return 0;
    if (nt === nq) return 1000;
    if (nt.startsWith(nq + ' ')) return 850;
    if (nt.includes(nq)) return 700;
    const qTokens = nq.split(' ').filter(Boolean);
    if (!qTokens.length) return 0;
    const tTokens = new Set(nt.split(' ').filter(Boolean));
    let coverage = 0;
    for (const qt of qTokens) {
      let best = 0;
      for (const tt of tTokens) {
        const s = tokenScore(qt, tt);
        if (s > best) best = s;
      }
      coverage += best;
    }
    if (coverage === 0) return 0;
    coverage /= qTokens.length;
    const lengthPenalty = Math.max(0, tTokens.size - qTokens.length);
    return Math.max(1, Math.trunc(coverage * 600 - lengthPenalty));
  }

  // ---------------- cleanDisplayTitle (display-only!) ----------------
  /**
   * Best-effort display title from a raw provider name. DISPLAY ONLY — never feed
   * the result into matching, dedup or ids. Cuts at the first release marker
   * (paren/bracket/brace, pipe/bullet separator, hard release tag, dub-format tag,
   * size tag, separator+release junk) and drops everything from there on. Numeric
   * titles ("1917", "Blade Runner 2049") survive because they carry no marker.
   * Falls back to the raw string when nothing remains.
   */
  function cleanDisplayTitle(raw, fallbackToRaw = true) {
    if (raw == null) return '';
    const input = String(raw);
    if (!input.trim()) return input;
    let cut = input.length;
    const cutAt = (index) => { if (index >= 0 && index < cut) cut = index; };
    const mParen = FIRST_PAREN.exec(input); if (mParen) cutAt(mParen.index);
    const mSep = FIRST_SEPARATOR.exec(input); if (mSep) cutAt(mSep.index);
    const mHard = HARD_RELEASE_TAG.exec(input); if (mHard) cutAt(mHard.index);
    const mDub = DUB_FORMAT_TAG.exec(input); if (mDub) cutAt(mDub.index);
    const mSize = SIZE_TAG.exec(input); if (mSize) cutAt(mSize.index);
    const mJunk = SEPARATOR_THEN_JUNK.exec(input); if (mJunk) cutAt(mJunk.index);

    const head = input.slice(0, cut);
    const kept = head.split(/\s+/)
      .map((token) => trimChars(token, TOKEN_TRIM))
      .filter((token) => token.length > 0 && /[\p{L}\p{N}]/u.test(token))
      .join(' ');
    const result = trimChars(kept, LEADING_SEPARATORS).trim();
    if (fallbackToRaw) return result.length ? result : input.trim();
    return result;
  }

  // ---------------- merge ----------------
  function toScore(value) {
    if (value == null) return null;
    const n = typeof value === 'number' ? value : parseFloat(String(value).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  function pushMap(map, key, value) {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  }

  function firstMaxBySize(map) {
    let best = null;
    for (const [key, list] of map) {
      if (!best || list.length > best[1].length) best = [key, list];
    }
    return best;
  }

  function buildUnified(group, options) {
    const name = String(group[0].name ?? '').trim();
    const type = (group.find((item) => item.type != null) || {}).type ?? null;

    const seen = new Set();
    const sources = [];
    for (const item of group) {
      if (!item || item.apiName == null || item.url == null) continue;
      const source = {
        apiName: String(item.apiName),
        url: String(item.url),
        name: String(item.name ?? ''),
        year: yearOf(item),
        quality: item.quality != null ? String(item.quality) : null,
      };
      const key = `${source.apiName}::${source.url}`;
      if (seen.has(key)) continue;
      seen.add(key);
      sources.push(source);
    }
    const rankSources = options.rankSources || ((s) => s.slice());
    const ranked = rankSources(sources, cacheKeyOf(name));
    const byIdentity = new Map(group.map((item) => [`${item.apiName}::${item.url}`, item]));
    const rankedItems = ranked.map((s) => byIdentity.get(`${s.apiName}::${s.url}`)).filter(Boolean);

    const posterSource = rankedItems.find((item) => item.posterUrl) || null;
    const posterHeadersSource = rankedItems.find((item) => item.posterHeaders && Object.keys(item.posterHeaders).length) || null;

    let score = null;
    for (const item of group) {
      const v = toScore(item.score);
      if (v != null && (score === null || v > score)) score = v;
    }

    // Android: first provider-reported year in group order (not rank order)
    const year = group.map(yearOf).find((y) => y != null) ?? null;

    const bucketKey = displayKeyOf(group[0]);
    return {
      id: stableCardId(bucketKey, group.map(keyYearOf).find((y) => y != null) ?? null),
      name,
      url: ranked.length ? ranked[0].url : group[0].url,
      apiName: ranked.length ? ranked[0].apiName : group[0].apiName,
      type,
      posterUrl: posterSource ? posterSource.posterUrl : null,
      posterHeaders: posterHeadersSource ? posterHeadersSource.posterHeaders : null,
      quality: ranked.find((s) => s.quality)?.quality ?? null,
      score,
      year,
      sources: ranked,
    };
  }

  /**
   * Groups items into one unified card per unique title.
   * options: { query?, health?, cache?, rankSources?(sources, cacheKey) -> ranked[] }
   * With no query the group order is first appearance; with a query the list is
   * ranked by relevanceScore (stable). Sources inside a card are rank-ordered.
   */
  function unify(items, options = {}) {
    if (!Array.isArray(items) || items.length === 0) return [];
    const rankSources = options.rankSources || ((sources) => sources.slice());

    const buckets = new Map();
    const bucketOrder = [];
    for (const item of items) {
      if (!item) continue;
      const key = displayKeyOf(item);
      let bucket = buckets.get(key);
      if (!bucket) { bucket = []; buckets.set(key, bucket); bucketOrder.push(key); }
      bucket.push(item);
    }

    const ordered = [];
    for (const key of bucketOrder) {
      const bucket = buckets.get(key);
      const strong = new Map();
      const weak = new Map();
      const none = [];
      for (const entry of bucket) {
        const providerYear = yearOf(entry);
        if (providerYear != null) {
          pushMap(strong, providerYear, entry);
        } else {
          const titleYear = trailingTitleYear(entry.name);
          if (titleYear != null) pushMap(weak, titleYear, entry);
          else none.push(entry);
        }
      }

      if (strong.size === 0) {
        if (weak.size === 0) {
          // No year evidence anywhere — nothing to split on
          ordered.push(bucket);
          continue;
        }
        // No provider years: the title number is all we have, trust it as clusters
        const largestWeak = firstMaxBySize(weak);
        largestWeak[1].push(...none);
        for (const [, list] of weak) ordered.push(list);
        continue;
      }

      // Weak evidence joins a matching strong cluster, otherwise the largest —
      // a title number is not a reliable year on its own ("Wonder Woman 1984" is 2020).
      const largest = firstMaxBySize(strong);
      for (const [titleYear, list] of weak) {
        if (strong.has(titleYear)) strong.get(titleYear).push(...list);
        else largest[1].push(...list);
      }
      largest[1].push(...none);
      for (const [, list] of strong) ordered.push(list);
    }

    const unified = ordered.map((group) => buildUnified(group, { rankSources }));
    if (options.query == null || !String(options.query).trim()) return unified;
    // Score once, then rank (stable).
    return unified
      .map((entry) => [entry, relevanceScore(options.query, entry.name)])
      .sort((a, b) => b[1] - a[1])
      .map(([entry]) => entry);
  }

  return {
    normalizeTitle,
    cleanDisplayTitle,
    stripAsciiDiacritics,
    trailingTitleYear,
    yearOf,
    typeBucket,
    displayKeyOf,
    cacheKeyOf,
    keyYearOf,
    stableCardId,
    relevanceScore,
    partialRatio,
    unify,
  };
}));
