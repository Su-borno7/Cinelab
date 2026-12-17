# Cinelab — Features

Cinelab is a free and open-source media centre for **Android** (phones, tablets and Android TV) and **PC**, built around the
community extension ecosystem (CloudStream-compatible). No account, no subscription, no
telemetry — you install third-party `.cs3` extensions explicitly.

Cinelab does **not** ship, host or endorse any content source.

> Cinelab is an independent project and is **not affiliated with or endorsed by** the
> CloudStream project or its authors.

---

## Shared across both apps

- **CloudStream-compatible extension ecosystem** — same `.cs3` packages, same `repo.json` repositories.
- **Movies, TV series and anime** — browsing, searching, detail pages, episodes, playback.
- **Home sections** from the extensions you enable.
- **Library** — bookmarks and "continue watching".
- **Watch progress** — per title and per episode, with resume.
- **Downloads** of direct media files.
- **Extensions manager** — add repositories, install / enable / update / remove extensions.
- **No telemetry.** All state (library, progress, settings, history) lives on your device.

---

## Cinelab for Android (`android-v1.0.8`)

Cinelab for Android (`com.cinelab.app`):

- The full extension-based experience — extension repositories, plugins, home, search,
  detail pages, episode/season browser, ExoPlayer-based playback, downloads, subtitles.
- **Android TV ready** — the same APK declares the Android TV (leanback) launcher, ships
  the TV banner, marks touchscreen optional and includes D-pad/remote-friendly TV
  layouts. Install it on a TV with `adb install` or a downloader/file-manager app. There
  is no separate TV binary or Play Store/Amazon Appstore listing yet; Fire TV can
  sideload the same APK.
- **Cinelab branding** throughout (app name, icons, colours). All app icons — Android
  launcher (adaptive + themed monochrome), TV banner, Play Store listing, splash,
  desktop installer, favicon — render the same **Netflix-style mark** (flat cinema-red
  `C` on a black badge), regenerated deterministically by `tools/make_icons.py`.
- **Redesigned interface** — Netflix-style `#141414` canvas with a flat cinema-red
  (`#E50914`) accent, white primary text on dark-gray surfaces, rounded Material 3
  component shapes, and **Inter** as the default typeface (Google Sans remains
  selectable); visually distinct from the upstream app.
- **Netflix** is the default theme (true near-black canvas + flat red accent, matching
  the desktop app); **Glass** remains available (frosted panels, full-capsule pills
  and a cinema-red aurora backdrop).
- **External subtitles & OpenSubtitles** — the player's subtitles panel always offers three
  sources: a local .srt/.vtt/.ass file (main-process picker, 5 MB cap), a direct URL, or an
  in-player OpenSubtitles.com search (free Consumers API key in Settings → Explore & tracking;
  stored as a sensitive credential like the TMDB/Trakt keys). Results are most-downloaded first
  with rating/download counts; one click downloads and attaches. External tracks are session-only
  and removable with an ✕. SRT/ASS are converted to WebVTT by the same pipeline as provider subs.
- **In-app updater** points at `Su-borno7/Cinelab` GitHub releases — installing
  `android-v*` releases delivers updates inside the app.
- Settings → About links to this repository.
- **Reproducible public release build** — signed with the public keystore committed at
  `android/keystore/cinelab-release.keystore`, so anyone can rebuild the exact signed APK
  (see `android/keystore/README.md`).
- Built and tested by GitHub Actions on every push to `android/**`; tagged `android-v*`
  releases are signed and attached automatically by `release-android.yml`.

## Cinelab for PC (`desktop-v1.0.10`)

An Electron app ("Cinelab for PC") for Windows and Linux (macOS via local build):

### What changed in 1.0.10

- **Unified search** — results from every enabled provider are merged into one card per
  title (Unicode-safe normalisation, typo-tolerant relevance, provider years as strong
  signals, live/audio/media type buckets for grouping, best poster/year kept). Merged
  cards carry an **"N sources"** chip; sources are ranked by measured quality. Search
  streams in with skeleton placeholders and re-merges with a ~150 ms debounce; "No
  results" only appears once every provider has answered. Client-side **Movies / Series /
  Anime / year** filter chips (Series includes cartoons, Asian dramas and documentaries)
  with a "Clear filters" empty state; **Load more** queries only providers with more
  pages. Keyboard: `/` focuses search, **Ctrl/Cmd+K** (or Ctrl/Cmd+Shift+P) opens the
  **command palette** — fuzzy-search every navigation target plus quick actions
  (toggle reduce motion / hardware acceleration, check for updates, reload the
  extension bridge, import an Android backup, or run a raw search). Arrows move
  between cards, Enter opens, Escape clears.
- **Source health & ranking** — the detail screen auto-loads the best-ranked source for a
  title. A **Source** button opens a picker with a green/amber/red/grey health dot per
  provider, measured success rate and average load time; picking one is remembered for
  that title. Automatic fallback: when a detail load fails, a stream can't be resolved, or
  playback errors fatally, the app switches to the next-ranked source ("Switching to a
  faster source…"), never loops A↔B, and reports cleanly when every source is exhausted.
- **Picture in Picture** — floating always-on-top player with its own play/pause and
  seek timeline (same ffmpeg-restart seek pipeline as the in-app player); it keeps
  playing when the main player closes and hands the stream back to the full player on
  demand.
- **Filters everywhere** — Explore gains Genre / Year / Sort dropdowns (TMDB discover,
  server-side; sections return when filters clear). Home gains a Type chip bar
  (All / Movies / Series / Anime / Live TV) over provider rows and a TMDB-powered
  Discover grid with the same genre/year/sort controls (key required, same as Explore).
- **Home hero** — "My List" button shares the same library key as the detail screen;
  titles are cleaned for display ("The English Patient" stays intact); type/year labels
  render only from reliable provider data; **NSFW picks are excluded unless adult content
  is enabled in Settings → Content**. The hero slowly auto-rotates (7 s) and pauses on
  background tabs, off-screen, hover and reduced-motion.
- **Update check** — fixed macOS asset matching (`.dmg`, was AppImage); 10 s timeout as
  the first step; ETag/If-None-Match caching and the ≥1 h throttle live in
  `update-check.json` (never in settings); auto-check stays quiet for 304/rate-limit/
  network errors; Settings shows the exact outcome (including error text); a newer
  release offers Download / Later / Skip this version. The desktop release workflow now
  refuses to tag a version ≤ the last released desktop tag. Update events are buffered
  in the main process and replayed on `did-finish-load` (no lost prompts at startup);
  a detected update opens a modal immediately (Windows/Linux AppImage self-update path)
  and again when the download is ready; background re-check runs hourly.
- **Extension reachability probe** — `raw.githubusercontent.com` is probed (5 s timeout)
  at startup in the background; any HTTP response counts as alive. jsDelivr rewriting is
  engaged **only after two consecutive failures** and is undoable from an in-app toast;
  the `jsdelivrProxy` setting stays as an explicit override.
- **Android backup import** — Settings → Android backup restores library, search history
  and watch positions from a Cinelab/CloudStream backup file. Accounts, settings and
  tokens are never imported; unknown keys are ignored and counted; an exact-count summary
  is shown.
- **Repository shortcodes (PC)** — "Add repository" accepts the same inputs as Android's
  Add-repository field: a plain URL, `cloudstreamrepo://` / `cs.repo` links (unwrapped), or a
  **cutt.ly / py.md shortcode** (`mycode` / `!mycode`) resolved through the redirect service
  without following it (the `Location` header is the repository URL). Shortcodes that 404,
  bounce back to the service itself, or fail to resolve give a plain-language error; the
  input box and toasts no longer leak IPC plumbing ("Error invoking remote method…").
- **Download all (PC)** — each repository's Discover section header and each Manage
  repositories card show a "Download all" button while at least one extension in that
  repo isn't installed yet (Android behaviour). Installing (re)installs every listed
  extension, sequentially, with the same HTTPS + hash verification as a single install;
  one bad extension never aborts the batch, progress shows as `done/total` on the
  button, and the summary reports installed vs failed by name — the PC analogue of
  Android's Repository row "Download all" (DownloadPluginsInRepository).
- **Hardening (review follow-up)** — the update throttle only advances after a valid
  answer from GitHub (200 with a release list, or 304 with a valid cached baseline), never
  on 5xx/rate-limit/garbage responses; the jsDelivr auto-switch engages only after two
  failures **separated in time** (≥ 60 s apart, persisted across launches) and the undo
  pins raw for good; `checkUpdatesOnLaunch` now defaults to on (fresh installs only);
  `openPath`/`showItemInFolder` are confined to the download and app-data folders and
  refuse executables; `sandbox: true` plus a `will-navigate` guard; `settings:set` accepts
  only known keys; TMDB/Trakt/AnimeSkip credentials never leave the main process
  (`settings:get` returns `secretSet` booleans); downloads write with back-pressure,
  delete partial files on failure, and persist interrupted downloads across restarts with
  one-click retry; fatal playback errors resume the fallback source at the exact position.
- Renderer issues fixed along the way: per-session proxy tokens with Host/Origin checks,
  extension installs resolving from a fresh HTTPS manifest (never the caller-supplied
  URL), corrupt store files backed up aside instead of overwritten, and timeouts on
  upstream fetches.

### Watching

- **Built-in player** — HLS via hls.js, DASH via dash.js, direct MP4 natively; source picker
  with quality-based ordering; hardware-accelerated decode (optional).
- **Protected streams** — player headers/`Referer` are routed through a loopback media proxy
  so header-gated CDNs still play.
- **Audio/container transcode (ffmpeg sidecar)** — streams Chromium cannot play
  (Matroska/AVI/TS containers, AC3/E-AC3/DTS audio) are remuxed to fragmented MP4 with
  AAC audio on the fly: h264 is copied, audio is transcoded, seeking restarts ffmpeg at
  the offset. Probed with ffprobe at play time; auto-engages for MKV/AC3/DTS sources
  and auto-retries once when the silence watchdog catches a muted stream. The static
  ffmpeg is downloaded by CI at package time (never committed), and transcoding is
  simply off in builds without it.
- **Subtitles** — WebVTT tracks render in-app with configurable size and colour; non-VTT
  subtitle URLs open in the system browser.
- **Resume anywhere** — per-episode and per-title position is remembered (toggleable),
  including a "continue watching" rail on Home and in Library.
- **Skip intro & outro** — auto-seek every episode by N seconds (configurable), or skip
  crowdsourced intro/recap/outro segments (see below).
- **Autoplay next episode** on `ended` when enabled.
- **Keyboard shortcuts** — `Space`/`K` play-pause, `J`/`L` ±5 s, arrows seek, `F` fullscreen,
  `P` picture-in-picture, `M` mute, `S` sources panel, `N` next episode, `Esc` close.

### Finding things

- **Explore** — a discovery screen powered by [TMDB](https://www.themoviedb.org): trending
  this week, popular, top-rated, now-playing and upcoming, for movies and series, with
  posters, ratings and pagination. Bring your own free TMDB API key (Settings → Explore &
  tracking) — the app ships with no baked-in key. This product uses the TMDB API but is not
  endorsed or certified by TMDB. Clicking a title searches your installed providers for it.
- **Home feed** populated from the home pages of your enabled providers, with skeleton
  loading and per-provider error reporting.
- **Universal search** across all enabled providers at once; provider scope chips (persisted)
  to narrow it; per-provider failure isolation; "Load more" pagination; search history with
  one-click removal.
- **Rich detail pages** — hero backdrop, year / duration / content rating / score, tags,
  plot, cast, recommendations, episode browser with season selector and watched markers.

### Discovery & tracking (optional, your own keys)

- **Skip intro / recap / outro** — while playing an episode, Cinelab fetches crowdsourced
  skip segments and shows a one-tap **Skip** button (or auto-seeks, your choice). Sources:
  [IntroDB](https://api.introdb.app) (needs the TMDB key to resolve IMDb ids) and, for anime,
  [AnimeSkip](https://anime-skip.com) (needs an AniList id — resolved automatically — plus
  your own AnimeSkip client ID; AniSkip data replaces IntroDB's when present, matching
  upstream semantics). Empty results and rate limits are cached/honoured; playback is never
  blocked by a missing segment.
- **Trakt scrobbling** — finished movies and episodes are reported to your Trakt history
  (`/scrobble/stop`) when signed in. Sign in from Settings → Explore & tracking using the
  device-authorization flow: you register a free Trakt API app at
  [trakt.tv/oauth/applications](https://trakt.tv/oauth/applications), paste its Client ID and
  Secret, and approve the code at trakt.tv/activate. Tokens live in a separate on-device
  secrets store (never in settings export) and refresh automatically. Titles are matched to
  TMDB ids best-effort via your TMDB key — scrobbling is skipped silently when no confident
  match exists. Cinelab has no account of its own and no telemetry.
- **No baked-in credentials** — TMDB, AnimeSkip and Trakt are all bring-your-own-key;
  nothing shared ships in the installer.

### Your data

- **Library** — bookmarks plus continue-watching, with poster cards and a one-click clear.
- **Custom lists (collections)** — organise the library into named collections: the detail
  screen's "Lists" button tags a title (creating the list inline works too), the Library
  screen filters the grid by collection chips ("+ New list", rename, delete — titles always
  stay in the library), and list membership never bumps a title to the top of the library.
- **Downloads queue** — direct media files as-is, plus HLS/DASH links remuxed to MP4 on-device
  by the bundled ffmpeg (`-c copy`, no re-encode) when it is present; pick a quality from a
  best-first chooser before queueing (single candidate skips the dialog); transient
  network/HTTP-5xx failures auto-retry with backoff (4xx is permanent); background
  completions raise a desktop notification you can click to focus the app; cancel, remove,
  "clear finished",
  open containing folder. Progress is saved locally.
- **Search history** — stored locally, removable per-entry or cleared with the list.

### Managing extensions

- **Extensions manager** built in: browse a built-in catalogue (verified sources first,
  community sources labelled), paste any `repo.json` URL, and install / enable / disable /
  update / remove extensions.
- **Reload into the bridge without restarting** — extensions are re-applied on enable,
  update, removal or launch.
- **jsDelivr proxy** option for GitHub-hosted repositories.
- **Auto-update extensions on launch** (optional) — updates raise an in-app modal naming
  what reloaded onto the bridge; failures surface as error toast / a failed list inside the
  same modal, never silently swallowed.
- **Filter** the catalogue/installed list by name, repo, or type; "installed only" toggle.

### Appearance & behaviour

- Theme (**Netflix** default / **Amoled Black** / **Linen Light**), **accent colour**
  palette (defaults to cinema red `#E50914`), bundled **Inter** typeface; top command
  bar navigation, grid poster walls, spotlight hero banner — visually distinct from
  the upstream app.
- **Reduce motion** (accessibility), **hardware acceleration** toggle.
- Default quality (Auto / Highest / Lowest), skip-intro seconds, autoplay next episode,
  remember position.
- Subtitle size and colour for WebVTT tracks.
- Download folder chooser; app data location shown in Settings.
- Frameless custom title bar with minimize / maximize / close.
- No telemetry; settings, library, progress and history are stored as JSON in the OS
  config directory (written atomically).

### Why it needs the bridge

`.cs3` extensions contain Android dex bytecode. The bundled **JVM bridge**
(`bridge/`) translates dex → jar at first load (cached), compiles the upstream
library to the JVM, and exposes the extension as a loopback HTTP API the app talks to.
Official installers **bundle a Temurin JRE 21**, so no separate Java install is required;
from source, a system Java 21+ is used instead. The bridge is started on demand and probed
over loopback; a stale bridge never leaves the UI hanging.

---

## The bridge (`bridge/`) — how `.cs3` extensions run on PC

- Parses `.cs3` packages and translates dex bytecode back to Java bytecode (dex2jar-style,
  cached under `<userData>/bridge-cache`).
- Compiles the upstream extension-API `library` module for the JVM — Android-only APIs are
  replaced by headless shims.
- Loads extensions in-process and serves a small loopback HTTP API:
  `/health`, `/providers`, `/home`, `/search`, `/load`, `/loadlinks`.
- Failures are isolated per extension — a broken plugin shows an error row instead of
  taking down the app. The renderer always degrades gracefully ("Bridge offline" guidance,
  retry button) when the sidecar is unavailable.
- Verified in CI: full `:app:installDist` build plus a health-endpoint smoke test on every
  push to `bridge/**`.

### Known limits

- WebView-based providers are constrained by headless shims.
- HLS/DASH streams play in-app and are downloadable via ffmpeg stream-copy remux to MP4
  (no re-encode); without the bundled ffmpeg only direct files are offered.
- Subtitle rendering in the player is WebVTT-only.
- Extensions execute third-party code — install only repositories you trust.

## Deliberately missing

- No Cinelab account, cloud sync service, or telemetry. Optional third-party sign-ins
  (Trakt) use your own API app and credentials.
- No content bundled or endorsed; extensions are third-party.
- Desktop installers are unsigned (Windows SmartScreen will warn on first run);
  Android APKs are signed with the committed public keystore.

## Prior art & credits

The skip-segment design (IntroDB/AniSkip sources, cache semantics, segment sanitizing) was
ported as a re-implementation from [akashdh11's Cinelab](https://github.com/akashdh11/cinelab)
(GPL-3.0). No upstream code was copied; the desktop app talks to the same public HTTP APIs.
TMDB artwork is © TMDB and used under their terms — always load live from image.tmdb.org.

## Where to get it

| Platform | Latest | Artifact (current published file names) |
|----------|--------|----------|
| Android phones, tablets & Android TV | [`android-v1.0.32`](https://github.com/Su-borno7/Cinelab/releases/tag/android-v1.0.32) | `Cinelab-1.0.32-android.apk` |
| Linux    | [`desktop-v1.0.33`](https://github.com/Su-borno7/Cinelab/releases/tag/desktop-v1.0.33) | `Cinelab-1.0.33-linux-x86_64.AppImage` |
| Windows  | [`desktop-v1.0.33`](https://github.com/Su-borno7/Cinelab/releases/tag/desktop-v1.0.33) | `Cinelab-1.0.33-win-x64.exe` |

> **Rename note:** the project was rebranded *Skystream → Cinelab*. The published
> `android-v1.0.5` / `desktop-v1.0.3` releases were built from the pre-rename
> commit — the APKs and installers in them keep the historical `Skystream-*` file
> names and the pre-rename `com.skystream.app` identity. From `android-v1.0.6` /
> `desktop-v1.0.4` onward, Android's applicationId is `com.cinelab.app` and CI
> produces `Cinelab-*` artifacts.
