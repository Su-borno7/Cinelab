'use strict';
/**
 * Cinelab — pre-roll intro decision.
 *
 * Pure, dependency-free decision function used by the renderer before starting
 * ANY playback session. Safe to load in the renderer (defines window.CinelabPrerollIntro)
 * and under `node --test` (module.exports).
 *
 * The pre-roll intro is a short cinelab ident shown once per FRESH content
 * start. It must never interrupt: resumes, auto-played next episodes, retries /
 * source switches / transcode restarts, or a local file the user was part-way
 * through. Fullscreen and PiP transitions do not re-enter this decision at all.
 *
 * Rules — the intro plays only when ALL of these hold:
 *   (a) Settings toggle "Play intro before content" is ON (store default: true);
 *   (b) This is a fresh start: resumePositionMs <= 0 (never on resume), which
 *       also covers local/downloaded playback — a local file with no resume
 *       position is fresh and may play the intro, one with resume may not;
 *   (c) NOT auto-playing the next episode;
 *   (d) NOT a retry / source fallback / transcode restart.
 *
 * @param {object} opts
 * @param {boolean} opts.enabled          Settings toggle. Must be === true.
 * @param {number}  [opts.resumePositionMs]  Saved resume position in ms (0/absent = fresh).
 * @param {boolean} [opts.autoPlayNext]   True when started by the autoplay-next-episode chain.
 * @param {boolean} [opts.retry]          True for retries, source fallbacks and transcode restarts.
 * @param {boolean} [opts.local]          True for local/downloaded files (fresh local play is allowed).
 * @returns {boolean} true when the intro should play.
 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === 'object' && module.exports) module.exports = mod;
  else root.CinelabPrerollIntro = mod;
}(typeof self !== 'undefined' ? self : this, function () {

  function shouldPlayPreRollIntro(opts) {
    const o = opts || {};
    // (a) Settings toggle ON. Anything other than a true (the store always
    //     provides a boolean; anything else is treated as OFF — fail silent).
    if (o.enabled !== true) return false;

    // Normalize: anything that coerces to a truthy number wins; garbage/absent → 0 = fresh.
    // (NaN → 0 → fresh; null/undefined → 0 → fresh; negative → fresh; only a real positive value blocks resume)
    const resumeMs = Number(o.resumePositionMs) || 0;
    // (b) Fresh starts only. Never on resume (applies to local playback too).
    if (resumeMs > 0) return false;
    // (c) Never for auto-played next episodes.
    if (o.autoPlayNext === true) return false;
    // (d) Never for retries / source switches / transcode restarts.
    if (o.retry === true) return false;
    // (e) Local/downloaded playback: fresh is fine, resume excluded above
    //     (spelled out so the intent survives refactors).
    if (o.local === true && resumeMs > 0) return false;

    return true;
  }

  return { shouldPlayPreRollIntro };
}));
