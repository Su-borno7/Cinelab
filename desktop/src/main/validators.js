'use strict';
/**
 * Shared HTTP validator helpers for download resume correctness.
 *
 * RFC 7233 §4.1 (If-Range) puts the identity check on the server. Not every
 * origin honors it, so the single-stream and segmented resume paths ALSO
 * verify the validator the origin re-presents on this response before trusting
 * staged bytes. Offsets and sizes are never proof of identity — a same-size
 * replacement at the same URL would otherwise splice into the staging file.
 */

/** Weak-tolerant comparison key: strip a leading W/ so "W/\"abc\"" matches "\"abc\"". */
function weakEtagKey(etag) {
  return String(etag || '').trim().replace(/^W\//i, '');
}

/** Weak-tolerant etag equality. False when either side is missing — never a positive. */
function etagsMatch(a, b) {
  if (!a || !b) return false;
  return weakEtagKey(a) === weakEtagKey(b);
}

/** Exact Last-Modified equality (HTTP-date is second-granular; trim for header noise). */
function lastModifiedMatches(a, b) {
  if (!a || !b) return false;
  return String(a).trim() === String(b).trim();
}

module.exports = { weakEtagKey, etagsMatch, lastModifiedMatches };
