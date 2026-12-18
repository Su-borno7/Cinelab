'use strict';
/**
 * Local-media sandbox bookkeeping — where may the app serve/probe/reveal files?
 *
 * The downloads folder is configurable and the registry remembers the absolute
 * filePath of every download. "Current download folder only" would orphan every
 * file downloaded before a folder change: both playback (resolveLocalMediaTarget /
 * proxy /local) and shell reveal would refuse them. The sandbox is therefore the
 * set of folders we know a download was ever written to: the current folder plus
 * registry-recorded filePath directories plus any previously configured folder
 * remembered in the `downloadDirHistory` flag (noted when the user switches).
 *
 * Callers must never accept renderer-supplied roots — everything here is derived
 * from main-process state.
 */
const path = require('path');

/** Resolve + dedupe a list of candidate roots; UNC/absolute paths only. */
function normalizeRoots(candidates, dirOf) {
  const roots = new Set();
  for (const raw of candidates || []) {
    if (!raw) continue;
    try {
      const value = String(raw);
      const resolved = dirOf ? path.dirname(path.resolve(value)) : path.resolve(value);
      if (resolved) roots.add(resolved);
    } catch { /* ignore an unresolvable candidate */ }
  }
  return [...roots];
}

/**
 * @param {{ current?: string|null, history?: string[], filePaths?: string[] }} input
 * @returns {string[]} absolute root directories a download may live in
 */
function mediaRoots({ current, history, filePaths } = {}) {
  const roots = new Set(normalizeRoots(current ? [current] : [], false));
  for (const dir of normalizeRoots(history, false)) roots.add(dir);
  for (const dir of normalizeRoots(filePaths, true)) roots.add(dir);
  return [...roots];
}

/** True when `resolved` is one of the roots or strictly inside one (component-aware). */
function isInsideRoots(resolved, roots) {
  let target;
  try { target = path.resolve(resolved); } catch { return false; }
  return (roots || []).some((root) => {
    const rel = path.relative(root, target);
    return rel === '' || (!!rel && !rel.startsWith('..') && !path.isAbsolute(rel));
  });
}

module.exports = { mediaRoots, isInsideRoots, normalizeRoots };
