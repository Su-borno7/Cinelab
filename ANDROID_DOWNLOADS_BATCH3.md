# Batch 3: Android downloads — investigation and implementation status

**Device verification remains outstanding.** Detail submits direct MP4 candidates to the existing queue; HLS, DASH, protected sources and separate-audio sources remain disabled. Downloads shows live queue progress, retry, confirmed removal and clear-finished actions. Unit and emulator tests are not real-provider or phone verification. The historical investigation notes below describe earlier stages.

## Existing Android backend (code review, not device-tested)

- `VideoDownloadManager` and `DownloadQueueManager` already implement a persistent queue, a foreground `DownloadQueueService`, download status/progress events, resume packages, cancellation and file metadata. This is preferable to duplicating the whole downloader in Compose or copying Electron/FFmpeg code. The manifest already declares the data-sync foreground service.
- `downloadSingleEpisode` accepts `VIDEO` direct links, attempts `M3U8` through `downloadHLS`, and explicitly rejects DASH, torrent and magnet. Direct files are saved using an `.mp4` extension even though `VIDEO` describes a byte stream, not a verified MP4 container. The existing HLS path must not be advertised as reliable in the new UI until it is exercised with representative streams, headers, restart/recovery and offline playback. DRM, external separate audio tracks, and live/unsupported variants need explicit rejection or separately tested support.
- Planned initial Cinelab support is **conservatively limited to direct HTTP(S) `.mp4` candidates**. The isolated `DownloadSourcePolicy` rejects known HLS, DASH, protected streams, separate-audio sources and other inputs with reason strings. A `.mp4` URL is not proof of the response type: the future download path must validate redirects, HTTP failures and content before reporting success. Extensionless direct video is intentionally rejected by this preliminary policy. HLS and DASH are not enabled in the Cinelab UI by this change.
- The Compose player DTO currently drops DRM and separate-audio metadata from the original `ExtractorLink`. Selection must use the original link or preserve all required metadata; never reconstruct a supposedly safe link from only its URL/name. Provider URLs, request headers, referers and extractor data can contain credentials; keep them out of logcat and user-facing errors. The queue debug log no longer stringifies the entire wrapper.

## Integration work remaining

1. Initialize/recover the existing queue safely for `CinelabActivity`: its current `init` is called by legacy `MainActivity`, not by the Compose activity, and starts a long-lived persistence collector on every call. Make initialization idempotent, confirm foreground-service startup restrictions and recovery after process death, and avoid falsely reporting success when `addToQueue` or service start fails.
2. Add source selection to Detail or the player using original link metadata. Queue a correctly populated `DownloadQueueItem` with stable **episode and parent IDs**, preserving headers/referer and any required provider metadata. Handle duplicate, expired and unsupported sources explicitly. Never log links or headers.
3. Build the screen from queue wrappers, active instances, episode records and file info. Existing `CinelabBridge.loadDownloads` reads **parent headers**, but active status is keyed by **episode ID**, so it cannot honestly represent an episode queue. Subscribe to lifecycle-aware queue/status/progress changes; recover and persist terminal status rather than calling an unknown or partial file complete. Show real byte progress when available and indeterminate progress otherwise.
4. Wire cancellation, retry, removal and clear-finished to actual backend operations. The legacy delete API is asynchronous and removes download file info only after file deletion; status events, episode/header cache cleanup, pending work, multi-episode parents, failures and retry source expiration need coordinated handling. Do not delete a parent header while another child remains. Keep partial failures visible.
5. Add a validated local `content://` / app-private file route for completed downloads, with a Media3 data-source factory supporting local URIs. Do not call a provider or network in offline mode. Preserve the existing subtitle/audio selection paths and test their regressions. Never mark a partial or missing file playable.
6. Add end-to-end tests covering real queue transitions and recovery, cancel/retry/remove/clear isolation, HTTP errors and unsupported formats, process recreation, local playback offline and app-storage permissions. The new tests currently cover preliminary source classification and Continue Watching/download **metadata** isolation only; they do not test a real download.

## Cache boundary

Continue Watching uses `cinelab_continue_watching_cache` and the resume/progress store; download headers/files use their own existing keys, including `DOWNLOAD_HEADER_CACHE`, `DOWNLOAD_EPISODE_CACHE` and `KEY_DOWNLOAD_INFO`. Saving progress or clearing Library must not overwrite or delete download metadata or files. Deleting a download must not delete watch history. These boundaries require integration tests with real files and multiple episodes; the added JVM test only checks persisted file metadata.

## Confirmed-completion and offline-player slice

The downloader now records a completion marker only after a direct transfer has
finished with a known, exact byte count and no unwritten chunks. HTTP errors,
HTML/JSON error responses, incorrect resume ranges and short final responses
are rejected. A partial result is no longer a successful download. Confirmed
local `file://` and `content://` records can be opened from Downloads in the
existing player without calling a provider or changing Continue Watching.

These changes do **not** complete Batch 3: Downloads is still a snapshot rather
than a live manager; cancel, retry, remove and clear-finished remain unwired. Records written
before completion markers existed are deliberately not assumed complete and
therefore cannot yet be launched from the new offline button. Direct transfers
without a known length cannot be verified and are treated as failed; HLS is not
confirmed for this offline route. The new eligibility tests use simulated data;
there has been no phone or real-provider download verification.

## Detail picker

Detail reloads provider metadata to construct movie or episode targets using the
same IDs as the existing result screen, and retains original extractor objects
(including headers and referer) until enqueue. Only direct HTTP(S) `.mp4` URL
candidates are selectable; the URL extension does not prove the actual media
container. HLS remains disabled because the legacy HLS downloader has not been
validated for recovery, container correctness or offline playback. External
subtitle tracks are not downloaded through this picker; embedded tracks remain
part of the media. A successful enqueue reports acceptance, not a completed
download. The service-start failure message preserves the queued item for retry.

## Final manager slice — remaining work

The Compose Downloads screen is still a snapshot; live progress and action
buttons have not been implemented. Queue cancellation and failure handling no
longer intentionally overwrite one another through the downloader's stop-event
cleanup, and removing an absent queue ID no longer emits a false stopped status.
The isolation test exercises the legacy asynchronous file-deletion API against a
local test file and checks that Continue Watching, bookmarks and Collections
remain unchanged. This is not an end-to-end manager or device test.

Before exposing destructive actions, the UI needs an episode-keyed durable
record of queued/canceled/failed entries (including entries canceled before a
header exists), lifecycle-aware progress events, and coordination between queue
transitions, active transfers, and deletion completion. The legacy API deletes
asynchronously, and a failed or canceled instance can disappear from the active
instance list before its underlying transfer has finished. Do not infer that it
is safe to delete solely from that list, and do not implement clear-finished by
filtering display labels or the obsolete 98% heuristic.

## Manager implementation and remaining verification

The Downloads screen now offers retry when retained source metadata is available,
confirmed single removal, and confirmed clear-finished. Clear-finished rechecks
the completion marker and queue/worker state before removing each file; failures
are reported rather than counted as removals. Removal reserves the episode,
requests cancellation, waits for tracked jobs and refuses to delete on timeout.
Download headers are retained for legacy watch history, while removed orphan
headers are hidden from Downloads. Retry URLs may expire, and terminal status is
not durable across app restarts; retained entries may appear as unknown.

Tests simulate worker shutdown and timeout and exercise file removal isolation;
they do not establish real-provider behavior, crash recovery or phone storage
permissions. Multi-episode removal, content-URI storage, offline playback and
cancel/retry races still need device spot checks.

## HLS and DASH assessment

The source picker can submit HLS to CloudStream's legacy HLS downloader as an
explicitly experimental option. This only establishes queue routing, not a
verified offline download: that backend concatenates segments and does not write
the completion marker used by Cinelab's offline player. Such files are therefore
not presented as confirmed playable downloads. The picker warns about this before
submission. The targeted test checks the original HLS extractor reaches the queue;
it does not test a real provider or prove playable output.

DASH remains disabled. Media3 DASH playback dependencies are already present,
but adding DASH offline support requires a persistent Media3 DownloadManager /
DownloadService and cache, selecting representations and preserving headers,
recovery and deletion integration, durable completion/status mapping, and an
offline player data source backed by the same cache. It also needs real manifest,
multiple-track, storage, cancellation and process-restart tests. This is not a
self-contained picker change and is not represented as supported.

## Completion investigation (device report on a98dad5)

Code review identified two independent false-negative paths, but does not prove
which occurred on the reported device: direct transfers were rejected whenever
Content-Length was unknown, and the legacy HLS path never recorded a completion
marker. Direct streams now require normal completion of every chunk, a nonempty
file and no pending data, and compare a known length when available; the actual
closed-file length is persisted before confirmation. Byte requests ask for
identity encoding to keep range offsets stable. This does not prove an
unknown-length response was not truncated by a server that cleanly ended it.

For HLS, only finite, fully enumerated transport-stream playlists without
fragmented init maps, byte ranges, discontinuities, gaps or key rotation are
eligible for confirmation. All segments must be written and Android's media
extractor must find a video track. HLS variants outside these constraints remain
unsupported, and extractor detection alone does not prove entire-file playback.
Failures now expose locally generated stage, exception type and selected safe
numeric diagnostics; arbitrary provider exception text, URLs and headers are
intentionally omitted. The messages are in-memory, not retained across restart.
Real-provider and phone verification are still needed.
