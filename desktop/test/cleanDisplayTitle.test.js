'use strict';
/**
 * cleanDisplayTitle — display-only cleaner (hero, cards, detail header).
 * Never used for matching/dedup/ids. Ported from the Android
 * SearchUnifierDisplayTitleTest plus the brief's must-survive list.
 */
const test = require('node:test');
const assert = require('node:assert');

const { cleanDisplayTitle } = require('../src/renderer/lib/unify');

// ---------- brief's must-survive real titles ----------

test('real titles with language/genre words survive untouched', () => {
  const mustSurvive = [
    'The English Patient',
    'The Italian Job',
    'Bee Movie',
    'The Lego Movie',
    'Hindi Medium',
    'Original Sin',
    'Movie Night',
    'Original Pirates',
    'The Multi Man',
    'Audio Wave',
    'Jurassic Park Film',
    'The Original',
  ];
  for (const title of mustSurvive) {
    assert.equal(cleanDisplayTitle(title), title, title);
  }
});

test('numeric and bracket-only titles survive unchanged', () => {
  assert.equal(cleanDisplayTitle('1917'), '1917');
  assert.equal(cleanDisplayTitle('2012'), '2012');
  assert.equal(cleanDisplayTitle('1984'), '1984');
  assert.equal(cleanDisplayTitle('Blade Runner 2049'), 'Blade Runner 2049');
  assert.equal(cleanDisplayTitle('[REC]'), '[REC]');
  assert.equal(cleanDisplayTitle('(500) Days of Summer'), '(500) Days of Summer');
});

// ---------- release-style cut behaviour ----------

test('strips bracketed year and release tags, cuts at pipe', () => {
  assert.equal(
    cleanDisplayTitle('Priyotoma (2023) Bengali Movie WEB-DL | 1080p | 7.1'),
    'Priyotoma',
  );
});

test('only parenthesized year is removed', () => {
  assert.equal(cleanDisplayTitle('Dune (2021)'), 'Dune');
});

test('punctuation separator token is dropped, colon trimmed', () => {
  assert.equal(
    cleanDisplayTitle('Mission: Impossible – Dead Reckoning Part One (2023) WEB-DL 1080p'),
    'Mission Impossible Dead Reckoning Part One',
  );
});

test('english in the middle of a title is not stripped', () => {
  assert.equal(cleanDisplayTitle('The English Patient'), 'The English Patient');
  assert.equal(cleanDisplayTitle('The English Patient (1996)'), 'The English Patient');
});

test('original is not stripped from a title', () => {
  assert.equal(cleanDisplayTitle('The Original (2017)'), 'The Original');
});

test('separator directly followed by release junk cuts the title there', () => {
  assert.equal(cleanDisplayTitle('Movie Name - Hindi Dubbed'), 'Movie Name');
  assert.equal(cleanDisplayTitle('Movie Name | Hindi'), 'Movie Name');
});

test('hard release tag mid title cuts the title there', () => {
  assert.equal(cleanDisplayTitle('Priyotoma Bengali WEB-DL'), 'Priyotoma Bengali');
  assert.equal(cleanDisplayTitle('Hello 700MB'), 'Hello');
});

test('language word before the cut is kept', () => {
  assert.equal(cleanDisplayTitle('Priyotoma Bengali (2023)'), 'Priyotoma Bengali');
});

test('language and trailing genre word after a marker are stripped', () => {
  assert.equal(cleanDisplayTitle('3 Idiots (2009) Hindi Movie'), '3 Idiots');
});

test('file size tags are removed', () => {
  assert.equal(cleanDisplayTitle('Hisaab (2024) WEB-DL 1.4GB'), 'Hisaab');
  assert.equal(cleanDisplayTitle('Jaane Jaan (2023) 700MB'), 'Jaane Jaan');
  assert.equal(cleanDisplayTitle('Hello 1.4GB'), 'Hello');
});

test('source quality and resolution are removed', () => {
  assert.equal(cleanDisplayTitle('Train to Busan (2016) 1080p WEB-DL'), 'Train to Busan');
  assert.equal(cleanDisplayTitle('The Dark Knight (2008) [720p] x264'), 'The Dark Knight');
  assert.equal(cleanDisplayTitle('The Batman 2022 1080p BluRay HEVC'), 'The Batman 2022');
});

test('bengali-only title with tags collapses to the name', () => {
  assert.equal(cleanDisplayTitle('আনন্দ (2012) Bangla Movie'), 'আনন্দ');
});

test('japanese-only title with parenthesized year keeps the name', () => {
  assert.equal(cleanDisplayTitle('君の名は。 (2016)'), '君の名は。');
});

test('title that is only a year in parentheses falls back to raw', () => {
  assert.equal(cleanDisplayTitle('(2023)'), '(2023)');
});

test('multiple spaces collapse around removals', () => {
  assert.equal(cleanDisplayTitle('Interstellar    (2014)         WEB-DL'), 'Interstellar');
});

test('dual audio release tags are removed', () => {
  assert.equal(cleanDisplayTitle('Mirzapur (2018) Dual Audio WEB-DL'), 'Mirzapur');
  assert.equal(cleanDisplayTitle('Zindagi (2011) Dual Audio Hindi'), 'Zindagi');
});

test('dual audio tail without parentheses is cut', () => {
  assert.equal(cleanDisplayTitle('Mirzapur Dual Audio Hindi 2018'), 'Mirzapur');
});

test('empty input is returned as-is', () => {
  assert.equal(cleanDisplayTitle(''), '');
});

// ---------- extra real-world release-style titles ----------

test('real world release names reduce to the title', () => {
  const cases = [
    ['RRR (2022) Full Movie 1080p HDRip', 'RRR'],
    ['Sacred Games S01E01 WEB-DL 720p', 'Sacred Games S01E01'],
    ['Jerry Seinfeld The Exclusive 1080p HEVC', 'Jerry Seinfeld The Exclusive'],
    ['Andor Season 1 Complete WEB-DL 2160p', 'Andor Season 1 Complete'],
    ['Kantara Chapter 1 (2025) 4K Remux', 'Kantara Chapter 1'],
    ['Pathaan (2023) Hindi Dubbed 1080p', 'Pathaan'],
    ['Avatar The Way of Water (2022) 2160p WEB-DL DDP5.1', 'Avatar The Way of Water'],
    ['Vikram Vedha (2022) Tamil 1080p', 'Vikram Vedha'],
    ['Chehre (2020) Hindi Movie 720p HDRip', 'Chehre'],
    ['Sixty Four (2020) 480p', 'Sixty Four'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(cleanDisplayTitle(input), expected, input);
  }
});

test('display-only contract: matching helpers use their own rules', () => {
  // cleanDisplayTitle output feeds cards/hero only; normalizeTitle keeps its own
  const { normalizeTitle } = require('../src/renderer/lib/unify');
  assert.equal(normalizeTitle('The English Patient'), 'the english patient');
  assert.equal(normalizeTitle('RRR (2022)'), 'rrr'); // parenthesized year stripped for dedup
});
