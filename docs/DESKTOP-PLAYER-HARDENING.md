# Cinelab Desktop — Player Hardening & Fixes (December 2026)

This document records the problems we found and fixed in the Cinelab desktop player,
and the releases that followed. Everything here shipped through CI-verified builds on
the public repository; test counts and run numbers are quoted as recorded.

- **Scope:** desktop (Electron) player only. Android parity remains the priority and
  was not regressed.
- **Timeline:** 2026-12-13 → 2026-12-15.
- **Status at the time of writing:** desktop `1.0.30` published and CI-green (supersedes the startup-broken `1.0.20`).

Legend: **[F]** bug fix · **[U]** new capability · **[S]** shipped release

---

## 1. Playback hardening review (findings 1–9)

A code review of the playback path (`desktop/src/main/transcode.js`, `proxy.js`,
`preload.js`, `main.js`, `renderer/app.js`) produced nine findings. Worked and shipped:

| # | Finding | Status |
|---|---------|--------|
| 1 | Unbounded ffprobe time on flaky streams | **[U/F]** `probeWithBudget()` + skip-probing for URLs that never yield duration/codec info |
| 2 | `inputArgs` reflected arbitrary headers/flags into ffmpeg | **[F]** strict whitelist; header values flattened & CR/LF stripped |
| 3 | Bundled ffmpeg was fetched unpinned; checksums were verified by a temporary CI step | **[F]** pinned to `autobuild-2026-12-13-12-49` with repo-stored SHA-256, hard fail on mismatch (linux `d336c0659742b30b56a61865791a31a1e5a956089556516f16df95d9196b7b18`, win `acd91cf543337f4b0b31231c77e494b7b96b69d7d66b6dd2137f312a7960e7d7`); temporary step removed (`76bb0f2`) |
| 4 | Unlimited concurrent ffmpeg processes | **[F]** cap of 3 transcodes (`MAX_TRANSCODES`), 429 beyond it |
| 5 | `+faststart` on a never-ending fMP4 pipe (no moov atom to move) | **[F]** removed |
| 6 | No way to choose between dual audio tracks | **[U]** dual-audio picker in the HUD (`#pc-audio`); restarts the transcode with `-map 0:a:N` (`a=` param, validated ≤15) |
| 7 | HEVC/MPEG-4-class video Chromium cannot decode | **[F]** re-encode via `libx264 -preset veryfast -crf 23 -pix_fmt yuv420p`; `pickPlaybackMode` routes unsupported video to the sidecar |
| 8 | macOS packaging | **Skipped by user decision** (2026-12-14) |
| 9 | Code signing (Windows EV cert, Apple Developer ID) | **Open** — requires user-supplied certificates |

---

## 2. [S] desktop-v1.0.19 — hardening findings 6 & 7 shipped

- Tag `desktop-v1.0.19` (commit `7e39469`, branch `arena/7ffc56f6-skystream`).
- CI run `49278464496` — 4/4 jobs green (bridge build, Linux package, Windows package, tag checks).
- Published 2026-12-14T11:48:23Z. Assets:
  `Cinelab-1.0.19-linux-x86_64.AppImage` (359,491,446 B),
  `Cinelab-1.0.19-win-x64.exe` (286,271,014 B), blockmap (298,551 B),
  `latest.yml`, `latest-linux.yml`.
- Test suite: 279/279 green (5 new transcode/picker regression tests).

---

## 3. Post-1.0.19 bug reports → fixes — commit `b04460f`

User-reported with screenshots after 1.0.19 (Black Clover MKV, engine shown as ffmpeg/HLS.js,
`0:25 / 0:00` and `0:00 / 0:00` on the time HUD, black video):

### 3.1 [F] "Audio and video get unmatched" — A/V desync on transcode seeks
- **Root cause:** `-ss` was placed before `-i` (fast seek) while the video was stream-copied
  (`-c:v copy`). Copied video can only start at the keyframe at/ before the seek point, but the
  AAC audio is re-encoded sample-accurately at `-ss` — so picture and sound start apart by up
  to a GOP (often 5–10 s on long-GOP rips).
- **Fix:** seek restarts (`-ss > 0`) now force the same `libx264 veryfast crf 23 yuv420p`
  re-encode used for HEVC, so both tracks land on the same timeline. Initial playback
  (`-ss 0`) still stream-copies. Trade-off accepted: seeks on 4K/long-GOP HEVC cost a
  re-encode window (correctness over speed).

### 3.2 [F] "I can't forward or backwardsMKV videos" — seek bar dead, duration `0:00`
- **Root cause:** the fragmented-MP4 pipe from ffmpeg carries no duration and ffprobe often hit
  its budget on MKVs, so `durationSec` stayed `null` → `0:00 / 0:00`, and click-to-seek was
  gated on a known duration. Keyboard seeks still worked through the restart path but were
  unusable together with bug 3.1.
- **Fix:** the proxy now parses ffmpeg's own `Duration: HH:MM:SS.ss` banner from stderr
  (`parseFfmpegDuration`), fires a `transcode:duration` IPC once per transcode, and the renderer
  applies it to the time HUD, seek fill/knob and click-to-seek. (`player.transcode.url` keys the
  report to the active stream.)

### 3.3 [F] "In Player add to bookmarks don't work" — bookmark button looked inert
- **Root cause:** the button worked (toggle + toast "Added to library") but the `.active` class
  it toggles had **no CSS rule anywhere** — zero visual feedback, so the tap read as broken.
- **Fix:** `.pbtn.active` now tints the button and fills the bookmark glyph solid; the button
  carries `aria-pressed`; `refreshLibraryButton()` no longer leaks unhandled rejections.

---

## 4. [S] desktop-v1.0.20 — player focus fixes

- Tag `desktop-v1.0.20` (commit `b2c7161`, branch `arena/7ffc56f6-skystream`); docs header
  refresh in `973be77`.
- CI run `49287963209` — 4/4 jobs green (5m58s).
- Published 2026-12-14T12:42:10Z. Assets:
  `Cinelab-1.0.20-linux-x86_64.AppImage` (359,495,517 B),
  `Cinelab-1.0.20-win-x64.exe` (286,273,285 B), blockmap (298,568 B),
  `latest.yml`, `latest-linux.yml`.
- Test suite: **281/281** green.

### 4.1 [U] Loading spinner in the player
`#player-loading` overlay (pointer-events: none). Shown while the engine wants data that has
not arrived — first load, buffer underruns, source swaps, transcode restarts — and hidden on
`playing`/`canplay`. Also hidden when autoplay is blocked and a user gesture is required, so a
blocked autoplay no longer presents as an infinite black screen.

### 4.2 [F] Source redirect that stays in the player (better/working source)
Previously a fatal engine error closed the player and dumped the user back on the detail
screen (position preserved via a one-shot `pendingFallbackResumeMs` hand-off, but playback did
not continue). Now:

- `tryRedirectToBetterSource()` marks the failed provider as tried, ranks the title's sources
  with the persisted source-health stats, picks the next-ranked working one, and re-resolves
  links **in place** via the same machinery as the manual "Switch provider" panel — the player
  stays open and resumes at the absolute position (including any transcode `-ss` offset).
- If the in-place redirect fails, the old detail-screen fallback runs unchanged.
- Playback started from shelves (Library / Continue watching) synthesized no detail session, so
  both the redirect and the manual panel silently did nothing there. Sessions are now
  synthesized on play, seeding sibling sources from unified search cards when available.
- `switchPlayerProvider()` now returns success/failure, resumes at the absolute position,
  resets the fatal-failure latch, and re-marks failed providers as tried so the chain never
  re-picks a dead source. On exhaustion the user lands on the detail screen with the source
  picker, as before.

### 4.3 [F] ArrowLeft/ArrowRight double-seek
With the seek bar focused, `ArrowLeft/Right` fired both the seek-bar handler and the global
shortcut handler → seeked twice. The seek bar stops propagation now.

### 4.4 [F] Endless black screen guard
New 30 s stall watchdog: playback requested but no decodable frame arrives (e.g. an HLS stream
whose codec never reaches the decoder) redirects to the next working source instead of hanging
forever. Paused/ended streams never trigger it. Aggressive by design — a slow-but-alive source
(< readyState 2 for 30 s) could be redirected; the source picker remains the manual escape.

### 4.5 [F] Position math on source switches
`switchPlayerProvider` resumed from raw `currentTime`, losing the transcode offset; now uses the
absolute position. Double-counted timers/a11y nits around `refreshLibraryButton` were cleaned up
in 3.3.

---

## 5. Verification

- `npm test` → **281 passing, 0 failing** (transcode args, probe parsing, banner-duration
  reporting, renderer player flows, HEVC routing, dual-audio picker, fatal-error redirect
  resuming at the captured position).
- `node --check` on every edited JS file.
- GitHub Actions: `release-desktop.yml` run `49278464496` (v1.0.19) and `49287963209` (v1.0.20)
  — both 4/4 green (verify-newer-tag, bridge build, Linux package, Windows package).
- Artifacts above were uploaded by the workflow; the apps were **not** hand-run on this
  machine — see §6.

---

## 6. Known limitations / not verified

- In-app auto-update has never been watched end-to-end (the flow is tag → updater; we only
  observe that published `latest*.yml` files exist).
- The JVM extension bridge is only ever built by CI; it has not been exercised locally.
- No code signing yet (Windows EV cert / Apple Developer ID pending user-provided certificates);
  the installers will trigger SmartScreen prompts.
- macOS build is deliberately absent (user decision, 2026-12-14).
- Seek restarts on very long-GOP HEVC re-encode through libx264 even in `veryfast`; on weak
  hardware expect a noticeable catch-up window after a seek.
- CI-run artifacts are trusted on faith for behavior I could not observe locally; in-app checks
  after install should be treated as the real verification.

---

## 7. Traceability

| Commit | Contents |
|--------|----------|
| `76bb0f2` | Pin bundled ffmpeg to `autobuild-2026-12-13-12-49`; repo-stored SHA-256, hard fail on mismatch; remove temporary checksum step; drop `print-ffmpeg-hashes.yml` |
| `849d570` | Findings 6 & 7 — dual-audio picker (`a=` param) + HEVC re-encode (`venc=1`); ffprobe enumerates all audio streams |
| `7e39469` | **desktop-v1.0.19** cut & tagged |
| `b04460f` | Post-1.0.19 fixes — seek restarts re-encode (A/V desync), ffmpeg banner duration over `transcode:duration` IPC (seek bar/time HUD), bookmark button pressed state |
| `b2c7161` | **desktop-v1.0.20** — player loading spinner, in-player source redirect, shelf sessions, double-seek stop, 30 s stall watchdog, absolute resume math |
| `973be77` | Changelog header refresh |
| `323fcac` | **Duration pipeline fix** (released as **desktop-v1.0.22**)
| `ae22211` | **Seek stall watchdog** (released as **desktop-v1.0.25**): seeks no longer arm the 30 s fatal watchdog (it source-hopped to 00:00 whenever an output-seek restart took >30 s to first frame) — seeks get a 20 min non-fatal budget with a heads-up toast at 20 s; initial plays unchanged. Range probe now 4 s + per-origin definitive-answer cache |
| (1.0.24) | **Continue Watching removal**: per-card ✕ on both Continue Watching rows (Home/Library) clears the title's progress + `<key>::*` episode records; bookmarks untouched |
| UNRELEASED | **Download cancel looks dead on multi-GB BDIX files** (user report on 1.0.30): status only flipped after the abort unwound (seconds on a wedged socket → pill stuck at "downloading"). cancel() now flips non-done jobs to cancelled SYNCHRONOUSLY + renderer re-renders the row on ok + "Download cancelled." toast; 304/304 green, 2 new tests |
| `f9ce126` | **1080p forward-seek "Seek failed" storm** (released as **desktop-v1.0.30**) (user report on 1.0.29): (1) no diagnostics existed for an ffmpeg that died post-flush — proxy now reports exit-without-first-byte with the stderr tail via new `onTranscodeFail` → `transcode:failed` IPC → joined into the toast + console; (2) every <video> error in the 90 s seek window re-toasted — now once per seek; (3) network-uncertain Range probes re-ran per seek (4 s + extra connection vs hostile origins) — now cached 2 min; definitive answers unchanged; 302/302 green, 5 new tests |
| `d4148aa` | **Recent searches invisible on Search entry** (released as **desktop-v1.0.29**) (user report): #search-history only rendered from runSearch('') — never on screen entry or after clearing the box, so recent searches (and their × remove buttons) never appeared. Fixed by rendering on entry/clear + hiding on typing; new `history:remove` IPC replaces the clear+re-add shuffle; Android-parity "Clear recent searches" action with Undo toast; aria-labels on × buttons |
| `c30e5a0` | **1080p headerless-response kill** (released as **desktop-v1.0.29**) (user report after 1.0.28: seek/source-switch to 1080p → "player loads forever then errors"; 8 stacked "Seek failed" toasts): /transcode withheld headers until ffmpeg's first chunk AND Node buffers writeHead until first write → Chromium killed the headerless response mid-decode. Fixed by ~1 s header flush + res.flushHeaders() + pause/resume backpressure; 1 s grace preserves instant-failure 502; regression test added; 295/295 green |
| `e35b893` | **ROOT-CAUSE FIX (reproduced end-to-end)** (released as **desktop-v1.0.28**): `-accurate_seek` was emitted AFTER `-i` for the output-seek path** — it is an input-only option; ffmpeg aborted with "Option accurate_seek cannot be applied to output url pipe:1 → Error opening output files: Invalid argument" → proxy 502 → <video> 'error' → seek always failed on non-Range origins. Verified on a local no-Range host + 226 MB 1080p MKV: 502 in 0.08 s → fixed: HTTP 200, first byte 11.4 s, valid MP4. **The 1.0.24 output-seek fix never actually worked on any build.** Also: native seeks now always route to the sidecar; watchdog budget raised to 45 min |
| (1.0.24) | **Seek restart lands on 0:00 fix**: proxy Range-probes the origin before spawning a seek transcode; 206 keeps input seeking, otherwise ffmpeg spawns with `-ss` after `-i` — decode-and-discard guarantees the requested position on non-Range origins (input `-ss` was silently ignored there). *NOTE: the output-seek args also carried input-only `-accurate_seek`, which aborted ffmpeg instantly on EVERY output seek until the reproduced fix above — this row overstated the guarantee at the time.* |
| (post-1.0.22, unreleased) | **Resumable downloads + powerMonitor hooks** (external patch, verified in-repo): `.part` staging, persisted validators, Range/If-Range resume with 206-or-restart semantics, `powerMonitor.suspend/resume` → interruptActive/resumeInterrupted; common-lifecycle Continue Watching registration; seek-disabled toast; busy guards on player download/library + download rows |
| (post-1.0.22, unreleased) | **Resolving-stream loading icon**: the “Resolving stream…” toast now shows a spinner and persists until link resolution settles; `toastLoading()` helper, `.toast-loading` styles, regression test |
| `5b31aa9` | **Seek probe fail-forward** (released as **desktop-v1.0.26**): Range-probe network errors now fall FORWARD to the always-correct output seek (previously answered "range OK" → input seek → silent restart at 00:00); `<video>` error within 90 s of a seek restart now toasts "Seek failed on this source — reconnecting." |
| `7a4f122` | **1.0.26 on-device report** (released as **desktop-v1.0.27**): crossorigin="anonymous" on proxy media fixes the systematic false "No sound" toast (Web Audio zeroes no-cors elements); proxy retires same-target transcodes before the MAX_TRANSCODES cap check (seek restarts self-429'd → video error); video error within 90 s of a seek re-attaches the SAME source once (no more every-source-exhaustion toast); resume>0 attaches via the sidecar (native resume silently dropped on no-Range origins) |
| `82bafe7` | **ROOT-CAUSE FIX (NATIVE engine)** (released as **desktop-v1.0.26**): `video.seekable` zero-range detection — unseekable native seeks now route to `restartTranscodeAt` (ffmpeg `-ss` from byte 0) instead of a silently-ignored `currentTime` assignment; fixes the user report on 1.0.25 (NATIVE engine, provider-extension MKV, "seek resets to 00:00") |
| (post-1.0.22, unreleased) | **CSP fix**: `media-src … blob:` + `worker-src 'self' blob:` — hls.js/dash.js MSE attach and hls.js's blob worker were blocked by the meta CSP, blacking out every HLS source (engine HLS.JS, 0:00/0:00, no seek). Found via externally-published report; verified in-repo |: ffmpeg spawned with `-loglevel info -nostats` (the `Duration:` banner is INFO-level; `warning` suppressed it) and the renderer accepts the upstream `player.current.url` (the subscriber previously compared the loopback transcode URL it never matched) — MKV duration/seek now work. Banner parse is split-chunk safe. **Subtitle persistence**: `player.activeSubtitle` remembered and silently re-attached after every stream rebuild; `.vtt` and SRT/ASS paths both covered |
| `8f73255` | **Startup no-window fix** (released as **desktop-v1.0.21**): `app.whenReady()` evaluated `broadcastTranscodeDuration` in the MediaProxy options before its `const` declaration (temporal dead zone) → ReferenceError aborted startup before `createWindow()` — the released v1.0.20 showed no window at all. Moved the declaration ahead of the proxy; also hoisted `broadcastBridgeReady` to module scope (was `const` inside `registerIpc()`, a second free-variable ReferenceError once bridge startup resolved); pre-window failures now log and show an error dialog instead of exiting headless. New `test/startup.test.js` simulates the whole startup chain with a stubbed Electron and asserts the window is created and the IPC surface is wired; verified it fails on the v1.0.20 code with the exact production error |

| Release | Published (UTC) | Workflow run | Title |
|---------|----------------|--------------|-------|
| `desktop-v1.0.19` | 2026-12-14T11:48:23Z | `49278464496` | `desktop-v1.0.19` |
| `desktop-v1.0.20` | 2026-12-14T12:42:10Z | `49287963209` | `desktop-v1.0.20` |
| `desktop-v1.0.21` | 2026-12-14T14:48:56Z | `49312489380` | `desktop-v1.0.21` |
| `desktop-v1.0.22` | 2026-12-14T16:10:34Z | `49330231901` | `desktop-v1.0.22` |
| `desktop-v1.0.23` | 2026-12-15T04:48:47Z | `49465372876` | `desktop-v1.0.23` |
| `desktop-v1.0.24` | 2026-12-15T07:09:27Z | `49484780154` | `desktop-v1.0.24` |
| `desktop-v1.0.25` | 2026-12-15T08:16:23Z | `49495129315` | `desktop-v1.0.25` |
| `desktop-v1.0.26` | 2026-12-15T09:19:29Z | `49505730514` | `desktop-v1.0.26` |
| `desktop-v1.0.27` | 2026-12-15T09:52:32Z | `49511703904` | `desktop-v1.0.27` |
| `desktop-v1.0.28` | 2026-12-15T10:21:38Z | `49517043596` | `desktop-v1.0.28` |
| `desktop-v1.0.29` | 2026-12-15T13:47:55Z | `49554148950` | `desktop-v1.0.29` |
| `desktop-v1.0.30` | 2026-12-15T14:19:28Z | `49560618385` | `desktop-v1.0.30` |

Related files: `docs/DESKTOP-CHANGES.txt` (running changelog), `docs/FEATURES.md` (feature list).
