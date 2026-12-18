'use strict';
/**
 * Cinelab — on-the-fly stream transcoding (ffmpeg sidecar).
 *
 * Chromium cannot demux Matroska/AVI/MPEG-TS containers and cannot decode
 * AC3/E-AC3/DTS audio — BDIX sources are exactly that (MKV rips whose audio
 * "plays" as silence next to a working h264 picture). The only way to sound in
 * the app is to decode somewhere else, so the installer carries a static
 * ffmpeg (see release-desktop.yml — downloaded at package time like the JRE,
 * never committed) and the loopback proxy streams a fragmented MP4 with AAC
 * audio produced by it.
 *
 * Seek model: the transcoded stream can't be byte-ranged (it doesn't exist
 * yet), so seeking restarts the pipeline with `-ss <sec>` before the input;
 * the renderer keeps a transcode offset and adds it back when displaying and
 * persisting position. ffmpeg handles http(s) inputs with reconnect flags and
 * issues its own range requests; seeking into an m3u8 input works the same.
 *
 * Nothing in this file spawns anything unless asked. Tests inject fakes.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

/** Audio codec names (ffprobe codec_name) that Chromium will never decode. */
const UNSUPPORTED_AUDIO = new Set([
  'ac3', 'eac3', 'dts', 'dca', 'truehd', 'mlp',
  'wma', 'wmav2', 'wmapro', 'wmalossless',
]);

/** Container extensions Chromium cannot demux as a direct URL. */
const UNSUPPORTED_CONTAINER = /\.(mkv|avi|wmv|flv|asf|mpg|mpeg|ts|m2ts|mts|vob|3gp|ogm|divx)(\?|#|$)/i;

/** Video codec names (ffprobe codec_name) Chromium cannot decode — these get a libx264 re-encode. */
const REENCODE_VIDEO = new Set([
  'hevc', 'h265', 'mpeg4', 'vc1', 'wmv3', 'msmpeg4v3', 'msvideo1', 'h263', 'ffv1', 'prores',
]);

/**
 * A "local input" is an absolute filesystem path (never a URL) — the only local form the
 * IPC/proxy layers will hand ffmpeg, and they only do so after rooting it inside the
 * downloads folder. Deliberately NOT matching "file://…" URLs: those fail the absolute-path
 * test on every platform we ship, so a playlist can never smuggle a file reference through.
 */
function isLocalInput(target) {
  if (typeof target !== 'string' || !path.isAbsolute(target)) return false;
  if (/^[a-zA-Z]:[\\/]/.test(target)) return true; // Windows drive-letter path (C:\… or C:/…)
  if (/^\\\\/.test(target)) return true;        // Windows UNC path (\\server\share\…)
  return !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target);  // POSIX absolute paths carry no scheme
}

/** ffprobe/ffmpeg input flags built from the same header dictionary the proxy uses. */
function inputArgs(url, headers = {}) {
  if (isLocalInput(url)) {
    // Local files: file protocol ONLY — no http(s)/concat/subfile, so a local transcode
    // can never be turned into a read of arbitrary URLs either. HTTP-only flags (reconnect,
    // headers, user agent) don't apply to a plain file and are simply not emitted.
    return ['-protocol_whitelist', 'file'];
  }
  // Only network protocols: a hostile HLS/DASH playlist could otherwise point ffmpeg at
  // file:, concat: or subfile: URLs and have it read local files into the stream.
  const args = ['-protocol_whitelist', 'http,https,tcp,tls,crypto,data'];
  if (/^https?:\/\//i.test(url)) {
    args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
  }
  const ua = headers['User-Agent'] || headers['user-agent'] ||
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  args.push('-user_agent', String(ua).replace(/[\r\n]/g, ''));
  const headerLines = [];
  for (const [key, value] of Object.entries(headers || {})) {
    if (/^user-agent$/i.test(key)) continue;
    const k = String(key).replace(/[\r\n:]/g, '').trim();
    const v = String(value).replace(/[\r\n]+/g, ' ').trim();
    if (!k || !v) continue;
    headerLines.push(`${k}: ${v}`);
  }
  if (headerLines.length) args.push('-headers', headerLines.join('\r\n') + '\r\n');
  return args;
}

/**
 * Remux to fragmented MP4 with AAC audio.
 * `-ss` before `-i` = fast seek (keyframe-aligned by the streamer).
 *
 * Seek restarts (ss > 0) ALWAYS re-encode the video: with `-c:v copy` the video starts at the
 * keyframe at/ before `-ss` while the audio starts sample-accurately at `-ss` — the two would
 * be minutes apart on long-GOP rips (the "audio and video get unmatched" bug). Initial play
 * (ss = 0) stays stream-copy; seeks pay for a veryfast h264 re-encode to stay in sync.
 */
function buildFfmpegArgs({ url, headers, ss = 0, audioIndex = 0, reEncodeVideo = false, outputSeek = false } = {}) {
  // `-loglevel info -nostats`: the `Input #0 … Duration: HH:MM:SS.ss` banner is printed
  // at INFO — the default `warning` level suppresses it entirely, which is why the
  // player never learned the duration and the seek bar stayed dead.
  const args = ['-hide_banner', '-nostats', '-loglevel', 'info', '-nostdin'];
  args.push(...inputArgs(url, headers));
  const offset = Number.isFinite(ss) && ss > 0 ? Math.floor(ss) : 0;
  // Input seeking (-ss before -i) relies on the upstream supporting byte ranges; when the
  // proxy's probe says it does not, we fall back to OUTPUT seeking (-ss after -i): ffmpeg
  // decode-and-discards up to the offset. That is slower but always lands on the right
  // position — for non-seekable hosts the input -ss is silently ignored, which is why
  // clicking the progress bar used to restart the video from the very beginning.
  if (offset > 0 && !outputSeek) args.push('-ss', String(offset));
  const audio = Number.isInteger(audioIndex) && audioIndex >= 0 && audioIndex <= 15 ? audioIndex : 0;
  args.push('-i', String(url));
  // Output seeking: -ss AFTER -i is inherently sample-accurate (decode-and-discard up to
  // the target). `-accurate_seek` is an INPUT-only option and ffmpeg aborts with
  // "cannot be applied to output url" when it lands after -i (this exact bug made every
  // seek on non-Range origins die with Error opening output files: Invalid argument).
  if (offset > 0 && outputSeek) args.push('-ss', String(offset));
  args.push('-map', '0:v:0', '-map', `0:a:${audio}?`);
  if (reEncodeVideo || offset > 0) {
    // HEVC/10-bit/MPEG-4-class video: Chromium shows a black frame for these even after a
    // remux, so re-encode (the BtbN GPL build ships libx264). ~2-4× realtime on a modern CPU.
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'copy');
  }
  args.push('-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '160k', '-ac', '2');
  // (no +faststart: it rewrites the file afterwards and a pipe cannot be rewritten)
  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof');
  args.push('-f', 'mp4', 'pipe:1');
  return args;
}

/**
 * Remux an HLS/DASH stream into an MP4 FILE with stream copy — no re-encode.
 * `-c copy` cannot transcode into a different codec, so anything ffmpeg cannot
 * carry in MP4 (exotic video) fails with its own stderr, surfaced to the user.
 * A/V/S streams only: `-map 0` would drag Matroska cover-art attachments into
 * MP4 and fail the whole remux. Subtitles are converted to mov_text.
 */
function buildRemuxArgs({ url, headers, outPath } = {}) {
  const args = ['-hide_banner', '-nostats', '-nostdin', '-loglevel', 'info', '-y']; // -y: take over a stale .part without asking
  args.push(...inputArgs(url, headers));
  args.push('-i', String(url));
  args.push('-map', '0:v?', '-map', '0:a?', '-map', '0:s?');
  args.push('-c', 'copy', '-c:s', 'mov_text');
  // Fragmented MP4 with an empty moov up front: the .part file is a VALID,
  // seekable fMP4 prefix at every instant of the remux — that is what makes
  // “play while downloading” possible for HLS/DASH downloads in-app.
  args.push('-movflags', 'frag_keyframe+empty_moov+default_base_moof');
  args.push('-progress', 'pipe:1'); // machine-readable out_time_us on stdout (output option)
  args.push('-f', 'mp4', String(outPath));
  return args;
}

function buildFfprobeArgs({ url, headers } = {}) {
  const args = ['-v', 'error', '-nostdin'];
  args.push(...inputArgs(url, headers));
  args.push('-print_format', 'json');
  args.push('-show_entries', 'format=duration:stream=codec_type,codec_name:stream_tags=language,title');
  args.push('-i', String(url));
  return args;
}

/** ffprobe JSON → { durationSec, audioCodec, videoCodec } | null */
function parseProbeJson(raw) {
  let doc = null;
  try { doc = JSON.parse(raw); } catch { return null; }
  if (!doc || typeof doc !== 'object') return null;
  const streams = Array.isArray(doc.streams) ? doc.streams : [];
    const video = streams.find((s) => s && s.codec_type === 'video');
  const durRaw = doc.format && doc.format.duration;
  const durationSec = Number.isFinite(Number(durRaw)) && Number(durRaw) > 0 ? Number(durRaw) : null;
  const audios = streams.filter((s) => s && s.codec_type === 'audio');
  const audioStreams = audios.map((s, i) => ({
    audioIndex: i,
    codec: s.codec_name ? String(s.codec_name).toLowerCase() : null,
    language: s.tags && s.tags.language ? String(s.tags.language).toLowerCase().trim() : null,
    title: s.tags && s.tags.title ? String(s.tags.title).trim() : null,
  }));
  const audioCodec = audioStreams.length ? audioStreams[0].codec : null;
  const videoCodec = video && video.codec_name ? String(video.codec_name).toLowerCase() : null;
  return { durationSec, audioCodec, videoCodec, audioStreams };
}

/** Is this audio codec decodable by Chromium? */
function isUnsupportedAudio(codec) {
  if (!codec) return false;
  return UNSUPPORTED_AUDIO.has(String(codec).toLowerCase());
}

/** Is this video codec decodable by Chromium? */
function isUnsupportedVideo(codec) {
  if (!codec) return false;
  return REENCODE_VIDEO.has(String(codec).toLowerCase());
}

/** Does this URL/container need the transcoder regardless of codec info? */
function isUnsupportedContainer(url) {
  return UNSUPPORTED_CONTAINER.test(String(url || ''));
}

/**
 * Decide how to play a link. `probe` is the parsed ffprobe result (may be null).
 * Returns 'transcode' | 'legacy'. 'legacy' keeps the zero-copy hls.js/native path.
 */
function pickPlaybackMode(url, probe) {
  if (isUnsupportedContainer(url)) return 'transcode';
  if (probe && isUnsupportedAudio(probe.audioCodec)) return 'transcode';
  if (probe && isUnsupportedVideo(probe.videoCodec)) return 'transcode';
  return 'legacy';
}

/**
 * Resolve the ffmpeg/ffprobe binaries.
 * packaged: <resourcesPath>/ffmpeg/ffmpeg[.exe] (plus ffprobe sibling)
 * dev: CINELAB_FFMPEG env var, else bare 'ffmpeg' on PATH (availability is
 * verified by spawning -version, so a missing binary just disables transcode).
 */
function resolveFfmpegPaths({ isPackaged, resourcesPath, env = process.env, platform = process.platform } = {}) {
  const exe = (name) => (platform === 'win32' ? `${name}.exe` : name);
  if (env.CINELAB_FFMPEG) {
    const ff = env.CINELAB_FFMPEG;
    const ffprobe = env.CINELAB_FFPROBE || path.join(path.dirname(ff), exe('ffprobe'));
    return { ffmpeg: ff, ffprobe };
  }
  if (isPackaged && resourcesPath) {
    const dir = path.join(resourcesPath, 'ffmpeg');
    return { ffmpeg: path.join(dir, exe('ffmpeg')), ffprobe: path.join(dir, exe('ffprobe')) };
  }
  return { ffmpeg: exe('ffmpeg'), ffprobe: exe('ffprobe') }; // PATH lookup
}

/** Quick `ffmpeg -version` probe — is the sidecar usable? Never throws. */
function ffmpegAvailable(ffmpegPath, { timeoutMs = 4000, spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    try {
      const child = spawnImpl(ffmpegPath, ['-hide_banner', '-version'], { stdio: 'ignore' });
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(false); }, timeoutMs);
      child.on('error', () => { clearTimeout(timer); resolve(false); });
      child.on('close', (code) => { clearTimeout(timer); resolve(code === 0); });
    } catch {
      resolve(false);
    }
  });
}

/**
 * Probe a remote stream (duration + codecs). Never throws; returns
 * { durationSec, audioCodec, videoCodec } or { error: 'message' }.
 */
function probeRemote(ffprobePath, { url, headers, timeoutMs = 20000, spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    const args = buildFfprobeArgs({ url, headers });
    let child;
    try {
      child = spawnImpl(ffprobePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ error: String((err && err.message) || err) });
      return;
    }
    let stdout = '';
    let stderrTail = '';
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ error: `ffprobe timed out after ${Math.round(timeoutMs / 1000)}s` });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    child.stdout.on('data', (d) => {
      stdout += d;
      if (stdout.length > 512 * 1024) { // hostile/echoing response — bail
        child.kill('SIGKILL');
        finish({ error: 'ffprobe output too large' });
      }
    });
    child.stderr.on('data', (d) => { stderrTail = (stderrTail + d).slice(-4000); });
    child.on('error', (err) => finish({ error: String((err && err.message) || err) }));
    child.on('close', (code) => {
      if (code !== 0) {
        const tail = stderrTail.split(/\r?\n/).filter((l) => l.trim()).slice(-1)[0] || `exit ${code}`;
        finish({ error: `ffprobe failed: ${tail}` });
        return;
      }
      const parsed = parseProbeJson(stdout);
      finish(parsed || { error: 'ffprobe returned unparseable output' });
    });
  });
}

/**
 * Pull `HH:MM:SS.ss` out of ffmpeg's stderr banner (`Duration: 01:23:45.67, start: …`).
 * Returns null when absent/unparseable — callers treat the duration as unknown.
 */
function parseFfmpegDuration(text) {
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(String(text || ''));
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  const seconds = Number(m[3]);
  if (![hours, minutes, seconds].every(Number.isFinite)) return null;
  return hours * 3600 + minutes * 60 + seconds;
}

module.exports = {
  UNSUPPORTED_AUDIO,
  UNSUPPORTED_CONTAINER,
  REENCODE_VIDEO,
  isUnsupportedVideo,
  inputArgs,
  isLocalInput,
  buildRemuxArgs,
  buildFfmpegArgs,
  parseFfmpegDuration,
  buildFfprobeArgs,
  parseProbeJson,
  isUnsupportedAudio,
  isUnsupportedContainer,
  pickPlaybackMode,
  resolveFfmpegPaths,
  ffmpegAvailable,
  probeRemote,
};
