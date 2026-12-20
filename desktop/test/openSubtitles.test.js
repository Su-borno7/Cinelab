'use strict';
/**
 * OpenSubtitles client tests — all network access is injected.
 */
const test = require('node:test');
const assert = require('node:assert');

const { search, download, sanitizeLangs, API_BASE } = require('../src/main/openSubtitles');

const toAb = (buf) => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const okJson = (body) => { const b = Buffer.from(JSON.stringify(body)); return { ok: true, status: 200, json: async () => body, arrayBuffer: async () => toAb(b) }; };
const errJson = (status, body) => { const b = Buffer.from(JSON.stringify(body || {})); return { ok: false, status, json: async () => body, arrayBuffer: async () => toAb(b) }; };
const okText = (text) => { const b = Buffer.from(text, 'utf8'); return { ok: true, status: 200, json: async () => { throw new Error('not json'); }, arrayBuffer: async () => toAb(b) }; };

const subRow = (fileId, over = {}) => ({
  id: String(fileId),
  attributes: {
    language: 'en',
    release: 'Movie.2024.WEBRip.x264',
    download_count: 1234,
    ratings: 8.5,
    hearing_impaired: false,
    upload_date: '2024-01-01',
    uploader: { name: 'somebody' },
    files: [{ file_id: fileId, file_name: 'movie.srt' }],
    ...over,
  },
});

test('sanitizeLangs: normalizes case, dedupes garbage, caps at 4 and falls back to en', () => {
  assert.equal(sanitizeLangs('EN, BN'), 'en,bn');
  assert.equal(sanitizeLangs('en;drop,table--,fr'), 'fr'); // strict: 'endrop' is not an ISO code
  assert.equal(sanitizeLangs('pt-BR, EN'), 'pt-br,en');
  assert.equal(sanitizeLangs(''), 'en');
  assert.equal(sanitizeLangs('aa,bb,cc,dd,ee'), 'aa,bb,cc,dd');
  assert.equal(sanitizeLangs('!!!'), 'en');
});

test('search: hits the API with key + params and normalizes results', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return okJson({ total_count: 1, data: [subRow(42)] });
  };
  const res = await search({ apiKey: 'key-1', query: 'Moonrise Kingdom', season: '1', episode: '2', languages: 'en', fetchImpl, userAgent: 'Cinelab/test' });
  assert.equal(res.status, 'ok');
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].fileId, 42);
  assert.equal(res.results[0].release, 'Movie.2024.WEBRip.x264');
  assert.equal(res.results[0].downloads, 1234);
  assert.equal(res.results[0].rating, 8.5);
  assert.equal(res.results[0].uploader, 'somebody');
  const { url, headers } = calls[0];
  assert.ok(url.startsWith(`${API_BASE}/subtitles?`));
  assert.match(url, /query=Moonrise(%20|\+)Kingdom/);
  assert.match(url, /season_number=1/);
  assert.match(url, /episode_number=2/);
  assert.match(url, /languages=en/);
  assert.match(url, /order_by=download_count/);
  assert.equal(headers['Api-Key'], 'key-1');
  assert.match(headers['User-Agent'], /Cinelab/);
});

test('search: skips rows without a file id, caps results at 30', async () => {
  const rows = Array.from({ length: 35 }, (_, i) => subRow(i + 1));
  rows[0] = { id: 'x', attributes: { language: 'en', release: 'NoFiles', files: [] } };
  const fetchImpl = async () => okJson({ total_count: 35, data: rows });
  const res = await search({ apiKey: 'k', query: 'test', fetchImpl });
  assert.equal(res.results.length, 30);
  assert.equal(res.results.some((r) => r.release === 'NoFiles'), false);
});

test('search: 401/403 maps to a key problem, 429 to rate limit, 500 to service', async () => {
  const cases = [[401, /API key/i], [403, /API key/i], [429, /rate limit/i], [500, /having a moment/i]];
  for (const [code, rx] of cases) {
    const fetchImpl = async () => errJson(code, { message: '' });
    await assert.rejects(() => search({ apiKey: 'k', query: 'test', fetchImpl }), rx);
  }
});

test('search: refuses to run without an API key or too-short query', async () => {
  await assert.rejects(() => search({ apiKey: '', query: 'test' }), /No OpenSubtitles API key/);
  await assert.rejects(() => search({ apiKey: 'k', query: 'a' }), /title/);
});

test('download: POSTs file_id then fetches the temporary link and returns the text', async () => {
  const calls = [];
  const srt = '1\n00:00:01,000 --> 00:00:04,000\nHello\n';
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url === `${API_BASE}/download`) {
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { file_id: 42, sub_format: 'srt' });
      return okJson({ link: 'https://files.example.com/sub/42.srt', file_name: 'sub42.srt', remaining: 18 });
    }
    if (url === 'https://files.example.com/sub/42.srt') return okText(srt);
    throw new Error(`unexpected fetch: ${url}`);
  };
  const res = await download({ apiKey: 'k', fileId: 42, fetchImpl });
  assert.equal(res.status, 'ok');
  assert.equal(res.fileName, 'sub42.srt');
  assert.equal(res.text, srt);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.headers['Api-Key'], 'k');
});

test('download: quota exhausted (406) surfaces the API message', async () => {
  const fetchImpl = async () => errJson(406, { message: 'Download limit for anonymous users reached.' });
  await assert.rejects(() => download({ apiKey: 'k', fileId: 42, fetchImpl }), /quota/i);
});

test('download: refuses oversized subtitle files', async () => {
  const fetchImpl = async (url) => {
    if (url === `${API_BASE}/download`) return okJson({ link: 'https://files.example.com/big.srt' });
    return okText('x'.repeat(6 * 1024 * 1024));
  };
  await assert.rejects(() => download({ apiKey: 'k', fileId: 42, fetchImpl }), /too large/i);
});

test('download: rejects invalid file ids before any network call', async () => {
  let called = 0;
  const fetchImpl = async () => { called += 1; return okJson({}); };
  await assert.rejects(() => download({ apiKey: 'k', fileId: 'nope', fetchImpl }), /Invalid subtitle file id/);
  assert.equal(called, 0);
});

/* ── multi-file pack selection (review finding: wrong episode picked) ── */
const pack = (id, fileName) => ({ file_id: id, file_name: fileName });

test('search: a multi-file pack picks the file matching the requested episode, not files[0]', async () => {
  const row = subRow(1, {
    release: 'Show.Complete.Season.1',
    files: [pack(11, 'Show.S01E01.WEB.srt'), pack(13, 'Show.S01E03.WEB.srt'), pack(12, 'Show.S01E02.WEB.srt')],
  });
  const fetchImpl = async () => okJson({ total_count: 1, data: [row] });
  const res = await search({ apiKey: 'k', query: 'Show', season: '1', episode: '3', fetchImpl });
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].fileId, 13, 'the S01E03 file is picked');
  assert.equal(res.results[0].fileName, 'Show.S01E03.WEB.srt');
});

test('search: a pack with no identifiable match for the requested episode is skipped, never guessed', async () => {
  const row = subRow(1, {
    release: 'Show.Season.1.Pack',
    files: [pack(21, 'sub1.srt'), pack(22, 'sub2.srt')],
  });
  const fetchImpl = async () => okJson({ total_count: 1, data: [row] });
  const res = await search({ apiKey: 'k', query: 'Show', season: '1', episode: '3', fetchImpl });
  assert.equal(res.results.length, 0, 'an unidentifiable pack must not be offered for the episode');
});

test('search: a pack covering only other episodes is not offered for the episode', async () => {
  const row = subRow(1, {
    release: 'Show.Season.1',
    files: [pack(41, 'Show.S01E01.srt'), pack(42, 'Show.S01E02.srt')],
  });
  const fetchImpl = async () => okJson({ total_count: 1, data: [row] });
  const res = await search({ apiKey: 'k', query: 'Show', season: '1', episode: '3', fetchImpl });
  assert.equal(res.results.length, 0);
});

test('search: a lone unverifiable file in an episode search is kept (server already scoped it)', async () => {
  const row = subRow(1, { release: 'Show.Unknown.Release', files: [pack(31, 'sub.srt')] });
  const fetchImpl = async () => okJson({ total_count: 1, data: [row] });
  const res = await search({ apiKey: 'k', query: 'Show', season: '1', episode: '3', fetchImpl });
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].fileId, 31);
});

test('search: unscoped (movie) search keeps the first downloadable file', async () => {
  const row = subRow(1, { files: [pack(51, 'movie.en.srt'), pack(52, 'movie.fr.srt')] });
  const fetchImpl = async () => okJson({ total_count: 1, data: [row] });
  const res = await search({ apiKey: 'k', query: 'Show', fetchImpl });
  assert.equal(res.results.length, 1);
  assert.equal(res.results[0].fileId, 51);
});

test('scoreEpisodeFileName: SxxEyy, s1e3, 1x03, “season … episode …” score 2; weak markers score 1; unrelated score 0', () => {
  const { scoreEpisodeFileName } = require('../src/main/openSubtitles');
  assert.equal(scoreEpisodeFileName('Show.S01E03.WEB.srt', 1, 3), 2);
  assert.equal(scoreEpisodeFileName('show s1e3 hdtv.srt', 1, 3), 2);
  assert.equal(scoreEpisodeFileName('Show.1x03.WEB.srt', 1, 3), 2);
  assert.equal(scoreEpisodeFileName('Season 1 Episode 3 - Title.srt', 1, 3), 2);
  assert.equal(scoreEpisodeFileName('Show.S01E03.WEB.srt', 1, 4), 0, 'a different episode scores zero');
  assert.equal(scoreEpisodeFileName('ep03.srt', 1, 3), 1);
  assert.equal(scoreEpisodeFileName('episode-3.srt', 1, 3), 1);
  assert.equal(scoreEpisodeFileName('show.srt', 1, 3), 0);
  assert.equal(scoreEpisodeFileName('show.2024.1080p.srt', 1, 3), 0, 'years and resolutions are never evidence of an episode');
});

test('scoreEpisodeFileName: bare number is not enough evidence, but weak markers rank below S/E', () => {
  const { scoreEpisodeFileName } = require('../src/main/openSubtitles');
  assert.equal(scoreEpisodeFileName('3.srt', 1, 3), 0);
  assert.ok(scoreEpisodeFileName('S01E03.srt', 1, 3) > scoreEpisodeFileName('ep03.srt', 1, 3));
});

test('a conflicting season in the filename voids episode-only evidence (S02 E03 vs season 1)', () => {
  const { scoreEpisodeFileName } = require('../src/main/openSubtitles.js');
  // Requested season 1, file says season 2 — must not count as an episode-3 match.
  assert.equal(scoreEpisodeFileName('show S02 E03.srt', 1, 3), 0);
  assert.equal(scoreEpisodeFileName('show s02 e03.srt', 1, 3), 0);
  assert.equal(scoreEpisodeFileName('show.S02E03.srt', 1, 3), 0);
  assert.equal(scoreEpisodeFileName('show 2x03.srt', 1, 3), 0);
  assert.equal(scoreEpisodeFileName('season 2 episode 3.srt', 1, 3), 0);
  assert.equal(scoreEpisodeFileName('show S02E03.srt', 2, 3), 2, 'the matching season still scores strong');
  assert.equal(scoreEpisodeFileName('season 2 episode 3.srt', 2, 3), 2);
  // Episode-only evidence stays valid when no conflicting season is named.
  assert.equal(scoreEpisodeFileName('show E03.srt', 1, 3), 1);
  assert.equal(scoreEpisodeFileName('show ep03.srt', 1, 3), 1);
});

test('a multi-file pack offering only another season yields no file instead of the wrong one', () => {
  const pick = require('../src/main/openSubtitles.js').pickSubtitleFile;
  const files = [
    { file_id: 11, file_name: 'Show.S02E03.en.srt' },
    { file_id: 12, file_name: 'Show.S02E04.en.srt' },
  ];
  assert.equal(pick(files, { season: 1, episode: 3 }), null, 'season-2 pack must not serve season 1');
  const mixed = [
    { file_id: 21, file_name: 'Show.S02E03.en.srt' },
    { file_id: 22, file_name: 'Show.S01E03.en.srt' },
  ];
  assert.equal(pick(mixed, { season: 1, episode: 3 }).file_id, 22, 'the matching season’s file wins');
});

test('a lone wrong-season file does not fall back into a different-season search', () => {
  const { pickSubtitleFile } = require('../src/main/openSubtitles.js');
  // Reproduced shape: only “Show S02 E03.srt” in the result, season 1 requested.
  const files = [{ file_id: 99, file_name: 'Show.S02E03.en.srt' }];
  assert.equal(pickSubtitleFile(files, { season: 1, episode: 3 }), null,
    'the lone-file fallback must not resurrect a file whose name proves the wrong season');
  // Same pack while the seasons do agree stays available.
  const ok = [{ file_id: 98, file_name: 'Show.S01E03.en.srt' }];
  assert.equal(pickSubtitleFile(ok, { season: 1, episode: 3 }).file_id, 98);
  // A lone unverifiable file is still served (the server already scoped it).
  const unknown = [{ file_id: 97, file_name: 'random-release.srt' }];
  assert.equal(pickSubtitleFile(unknown, { season: 1, episode: 3 }).file_id, 97);
});

test('a resolution tag is not a season (Show.1920x1080.E03.srt)', () => {
  const { scoreEpisodeFileName, fileNameSeasons } = require('../src/main/openSubtitles.js');
  assert.deepEqual(fileNameSeasons('show.1920x1080.e03.srt'), [], '1080p must not read as a season');
  assert.deepEqual(fileNameSeasons('show.1280x720.e03.srt'), []);
  assert.deepEqual(fileNameSeasons('show.1x03.srt'), [1]);
  assert.deepEqual(fileNameSeasons('show.12x07.srt'), [12]);
  assert.equal(scoreEpisodeFileName('Show.1920x1080.E03.srt', 1, 3), 1, 'weak episode evidence still counts');
  // An explicit, incompatible season tag is still rejected outright.
  assert.equal(scoreEpisodeFileName('Show.1920x1080.S02E03.srt', 1, 3), 0, 'an explicit season tag still rejects, resolution or not');
  assert.equal(scoreEpisodeFileName('Show.1920x1080.S02E03.srt', 2, 3), 2, '…and still scores strong for season 2');
});

test('pickSubtitleFile: a lone file naming a DIFFERENT episode is a mismatch, not a fallback', () => {
  const { pickSubtitleFile } = require('../src/main/openSubtitles');
  assert.equal(pickSubtitleFile([{ file_id: 9, file_name: 'Show S01E02.srt' }], { season: 1, episode: 3 }), null);
  assert.equal(pickSubtitleFile([{ file_id: 9, file_name: 'Show 1x02.srt' }], { season: 1, episode: 3 }), null);
  assert.equal(pickSubtitleFile([{ file_id: 9, file_name: 'show.ep02.srt' }], { season: 1, episode: 3 }), null);
  assert.equal(pickSubtitleFile([{ file_id: 9, file_name: 'Show S01E03.srt' }], { season: 1, episode: 3 }).file_id, 9, 'lone matching file stays');
  assert.equal(pickSubtitleFile([{ file_id: 9, file_name: 'subtitle.srt' }], { season: 1, episode: 3 }).file_id, 9, 'lone unverifiable stays (server scoped)');
  assert.equal(pickSubtitleFile([{ file_id: 9, file_name: 'Show S02E03.srt' }], { season: 1, episode: 3 }), null, 'lone wrong-season stays rejected');
});

test('fileNameSeasons: a year inside a word is not a season; standalone S2024 is', () => {
  const { fileNameSeasons, scoreEpisodeFileName } = require('../src/main/openSubtitles');
  assert.deepEqual(fileNameSeasons('News2024.E03.srt'), [], 'News2024 is a title/year — no season token');
  assert.equal(scoreEpisodeFileName('News2024.E03.srt', 1, 3), 1, 'the valid file is offered as a weak episode match');
  assert.deepEqual(fileNameSeasons('Show.S01E03.srt'), [1]);
  assert.deepEqual(fileNameSeasons('Show S2024 E03.srt'), [2024], 'a standalone S2024 token reads as a 4-digit season');
  assert.deepEqual(fileNameSeasons('1920x1080.E03.srt'), [], 'resolutions are still never seasons');
  assert.deepEqual(fileNameSeasons('news2024.s01e03.srt'), [1], 'a real S01 token after a year-title still parses');
});

test('fileNameEpisodes: explicit episode markers extract the episode; bare numbers never do', () => {
  const { fileNameEpisodes } = require('../src/main/openSubtitles');
  assert.deepEqual(fileNameEpisodes('Show S01E02.srt'), [2]);
  assert.deepEqual(fileNameEpisodes('Show 1x02.srt'), [2]);
  assert.deepEqual(fileNameEpisodes('show.ep02.srt'), [2]);
  assert.deepEqual(fileNameEpisodes('Show.Episode.02.srt'), [2]);
  assert.deepEqual(fileNameEpisodes('episode 4.srt'), [4]);
  assert.deepEqual(fileNameEpisodes('S01.srt'), []);
  assert.deepEqual(fileNameEpisodes('show.srt'), []);
});
