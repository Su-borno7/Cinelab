'use strict';
/**
 * Cinelab — automatic source fallback selection (port of Android SourceFallback).
 *
 * nextSource(all, currentApiName, triedSources) returns the first source in the
 * given (ranked) order whose apiName is not in triedSources and is not the
 * current source. The current source is excluded even if the caller forgets to
 * add it to the tried set — a safety net against A↔B ping-pong. When nothing
 * remains, returns null so callers can surface the failure. Pure; a missing
 * list also yields null instead of throwing.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.CinelabSourceFallback = mod;
}(typeof self !== 'undefined' ? self : this, function () {

  function nextSource(all, currentApiName, triedSources) {
    if (!Array.isArray(all)) return null;
    const tried = triedSources instanceof Set ? triedSources : new Set(triedSources || []);
    for (const source of all) {
      if (!source || source.apiName == null) continue;
      if (source.apiName === currentApiName) continue;
      if (tried.has(source.apiName)) continue;
      return source;
    }
    return null;
  }

  return { nextSource };
}));
