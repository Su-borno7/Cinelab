'use strict';
/**
 * shouldPlayPreRollIntro — the pure decision behind the cinelab pre-roll ident.
 * Every fresh-start gate is covered: toggle, resume position, auto-next,
 * retry/source-fallback/transcode restart, and local/downloaded files.
 */
const test = require('node:test');
const assert = require('node:assert');

const { shouldPlayPreRollIntro } = require('../src/renderer/lib/prerollIntro.js');

test('plays on a fresh movie/episode start with the toggle on (the default)', () => {
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 0 }), true);
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true }), true, 'resumePositionMs absent counts as fresh');
});

test('never plays when the Settings toggle is off', () => {
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: false, resumePositionMs: 0 }), false);
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: undefined, resumePositionMs: 0 }), false, 'missing setting fails closed');
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: 1, resumePositionMs: 0 }), false, 'only strict true enables');
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: false, autoPlayNext: false, retry: false, local: true }), false);
});

test('never plays on resume — any positive resume position blocks it', () => {
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 1 }), false);
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 20001 }), false);
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 3_600_000 }), false);
});

test('fresh local/downloaded play may show the intro, resumed local never does', () => {
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 0, local: true }), true, 'fresh local play is allowed');
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 45_000, local: true }), false, 'resumed local file shows no intro');
});

test('never plays when auto-playing the next episode', () => {
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 0, autoPlayNext: true }), false);
});

test('never plays on retry / source fallback / transcode restart', () => {
  // retry after the provider list was exhausted (Retry button)
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 0, retry: true }), false);
  // in-player source switch, even with no resume position available
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 0, retry: true, local: false }), false);
  // restart after a transcode seek
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 12_000, retry: true }), false);
});

test('negative or non-numeric resume positions are treated as fresh', () => {
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: -5 }), true);
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: NaN }), true);
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: Number.POSITIVE_INFINITY }), false);
});

test('toggle-off beats everything else, everything else is independent', () => {
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: false, autoPlayNext: false, retry: false, resumePositionMs: 0, local: true }), false);
  // autoplay-next + retry both with a fresh resume: blocked by either rule independently
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 0, autoPlayNext: true, retry: false }), false);
  assert.strictEqual(shouldPlayPreRollIntro({ enabled: true, resumePositionMs: 0, autoPlayNext: false, retry: true }), false);
});
