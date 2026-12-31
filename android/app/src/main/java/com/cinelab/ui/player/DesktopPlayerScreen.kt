package com.cinelab.ui.player

import android.app.Activity
import android.content.pm.ActivityInfo
import android.os.Build
import android.os.SystemClock
import android.widget.Toast
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.compose.animation.*
import androidx.compose.foundation.*
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.onClick
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import com.cinelab.ui.theme.CinelabIcons
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.zIndex
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MergingMediaSource
import androidx.media3.exoplayer.source.SingleSampleMediaSource
import androidx.media3.common.MediaItem.SubtitleConfiguration
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.downloads.DownloadPickerDialog
import com.cinelab.ui.components.liquidGlass
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Player and view state must stay on Android's main looper, including after IO. */
internal suspend fun <T> onPlayerThread(block: suspend () -> T): T = withContext(Dispatchers.Main.immediate) { block() }

/**
 * Holds Media3 track information for subtitle selection.
 * Uses reference equality for mediaTrackGroup to detect group recreation.
 * Not a data class — equals/hashCode use identity for the group reference
 * so Compose recomposes when groups are recreated even if structurally equal.
 */
class TrackInfo(
    val mediaTrackGroup: androidx.media3.common.TrackGroup, // Store actual group reference
    val trackIndex: Int,
    val language: String?,
    val label: String?,
    val formatId: String?, // Stable identifier for the track
    val isSelected: Boolean, // Current selection state from Media3
    val displayLabel: String // Label for UI, with numbered suffix if needed
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is TrackInfo) return false
        // Use reference equality for mediaTrackGroup to detect recreation
        return mediaTrackGroup === other.mediaTrackGroup &&
               trackIndex == other.trackIndex &&
               isSelected == other.isSelected
    }

    override fun hashCode(): Int {
        // Use identity hashcode for mediaTrackGroup
        var result = System.identityHashCode(mediaTrackGroup)
        result = 31 * result + trackIndex
        result = 31 * result + isSelected.hashCode()
        return result
    }
}

/**
 * Desktop-style player for Cinelab Android.
 * Handles extraction internally using CinelabBridge.extractVideoLinks()
 * to preserve full metadata (headers, referer, subtitles).
 */
/** Injectable extraction boundary; the default keeps the production provider flow. */
fun interface PlayerLinkExtractor {
    suspend fun extract(providerName: String, providerUrl: String, isEpisode: Boolean): List<CinelabBridge.ExtractedLink>?
}

data class PlayerNextEpisode(val url: String, val title: String, val season: String?, val number: Int)

/** Optional injectable lookup for deterministic player tests. */
fun interface PlayerNextEpisodeResolver {
    suspend fun resolve(providerName: String, providerUrl: String, parentUrl: String): PlayerNextEpisode?
}

private val defaultPlayerLinkExtractor = PlayerLinkExtractor { name, url, episode ->
    if (episode) CinelabBridge.extractEpisodeLinks(name, url)
    else CinelabBridge.extractVideoLinks(name, url)
}

@OptIn(UnstableApi::class)
@kotlin.OptIn(ExperimentalLayoutApi::class)
@Composable
fun DesktopPlayerScreen(
    providerName: String,
    providerUrl: String,
    title: String = "",
    subtitle: String = "",
    isEpisode: Boolean = false,
    parentUrl: String = "",
    posterUrl: String = "",
    seasonName: String? = null,
    episodeNumber: Int? = null,
    onNextEpisode: (String, String, String?, Int?, Boolean) -> Unit = { _, _, _, _, _ -> },
    linkExtractor: PlayerLinkExtractor = defaultPlayerLinkExtractor,
    rememberProgress: Boolean = true,
    isBackupAttempt: Boolean = false,
    isAutoNext: Boolean = false,
    onExtractionFinished: ((Boolean, Long) -> Unit)? = null,
    tryBackupSource: (suspend () -> Boolean)? = null,
    nextEpisodeResolver: PlayerNextEpisodeResolver? = null,
    onBack: () -> Unit
) {
    val context = LocalContext.current
    val subtitleAppearance = remember(context) { PlayerPreferences(context) }
    val activity = context as? Activity
    val isInPip = (activity as? com.cinelab.ui.CinelabActivity)?.playerInPictureInPicture == true
    val scope = rememberCoroutineScope()

    // Decide from the persisted position in parallel with provider extraction. A recreated
    // destination remembers that an intro already started and must not replay it.
    var introShown by rememberSaveable { mutableStateOf(false) }
    var introBlocking by remember { mutableStateOf(
        shouldPlayPreRollIntro(subtitleAppearance.playPreRollIntro, 0L, isAutoNext, isBackupAttempt, introShown)
    ) }
    var showIntro by remember { mutableStateOf(false) }
    val progressLookup = remember(providerName, providerUrl, rememberProgress) {
        scope.async(Dispatchers.IO) {
            try {
                if (rememberProgress && CinelabBridge.getPref(context, "remember_pos", true))
                    CinelabBridge.getWatchProgress(providerUrl, providerName) else null
            } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
        }
    }
    LaunchedEffect(progressLookup) {
        val progress = progressLookup.await()
        if (shouldPlayPreRollIntro(subtitleAppearance.playPreRollIntro, progress?.first ?: 0L,
                isAutoNext, isBackupAttempt, introShown) && !isInPip) {
            introShown = true
            showIntro = true
        } else introBlocking = false
    }

    // Extraction state
    var links by remember { mutableStateOf<List<CinelabBridge.ExtractedLink>>(emptyList()) }
    var currentLinkIndex by remember { mutableIntStateOf(0) }
    var isExtracting by remember { mutableStateOf(true) }
    var extractionError by remember { mutableStateOf<String?>(null) }
    var tryingBackupSource by remember { mutableStateOf(isBackupAttempt) }

    // Player state
    var isPlaying by remember { mutableStateOf(false) }
    var playbackState by remember { mutableIntStateOf(Player.STATE_IDLE) }
    var currentPosition by remember { mutableLongStateOf(0L) }
    var duration by remember { mutableLongStateOf(0L) }
    var bufferedPosition by remember { mutableLongStateOf(0L) }
    var playbackSpeed by remember { mutableFloatStateOf(1f) }
    var isMuted by remember { mutableStateOf(false) }
    var volume by remember { mutableFloatStateOf(1f) }
    var isLoading by remember { mutableStateOf(true) }
    var hasError by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf("") }
    var isFullscreen by remember { mutableStateOf(true) } // Start in fullscreen (landscape)
    var showControls by remember { mutableStateOf(true) }
    var showSourcesPanel by remember { mutableStateOf(false) }
    var showSettingsPanel by remember { mutableStateOf(false) }
    var showDownloadDialog by remember { mutableStateOf(false) }
    var autoNextEnabled by remember { mutableStateOf(subtitleAppearance.autoNextEpisode) }
    var autoNextCancelled by remember(providerName, providerUrl) { mutableStateOf(false) }
    var nextDispatched by remember(providerName, providerUrl) { mutableStateOf(false) }
    var nextCountdown by remember(providerName, providerUrl) { mutableStateOf<Int?>(null) }
    val downloadTitleUrl = if (isEpisode) parentUrl else providerUrl
    val canDownload = providerName.isNotBlank() && providerUrl.isNotBlank() && downloadTitleUrl.isNotBlank()
    var playerSubtitleSize by remember { mutableStateOf(subtitleAppearance.subtitleSize) }
    var playerSubtitleColor by remember { mutableStateOf(subtitleAppearance.subtitleColor) }
    var rememberPosition by remember { mutableStateOf(CinelabBridge.getPref(context, "remember_pos", true)) }
    var showAudioPanel by remember { mutableStateOf(false) }
    var audioTracks by remember { mutableStateOf<List<TrackInfo>>(emptyList()) }
    var previousOrientation by remember { mutableIntStateOf(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED) }
    var previousCutoutMode by remember { mutableStateOf<Int?>(null) }
    var previousSystemUiVisibility by remember { mutableIntStateOf(0) }
    var previousStatusBarVisible by remember { mutableStateOf<Boolean?>(null) }
    var previousNavBarVisible by remember { mutableStateOf<Boolean?>(null) }
    var previousCaptionBarVisible by remember { mutableStateOf<Boolean?>(null) }
    var previousSystemBarsBehavior by remember { mutableStateOf<Int?>(null) }
    var initialStateCaptured by remember { mutableStateOf(false) }
    
    // Subtitle state - tracks from provider (for creating MediaSources)
    var providerSubtitleTracks by remember { mutableStateOf<List<CinelabBridge.SubtitleTrack>>(emptyList()) }
    // Actual Media3 subtitle tracks (from player after preparation)
    var media3SubtitleTracks by remember { mutableStateOf<List<TrackInfo>>(emptyList()) }
    var selectedTrackFormatId by remember { mutableStateOf<String?>(null) } // null = off, otherwise formatId
    var subtitleSelectionRevision by remember { mutableLongStateOf(0L) }
    fun selectSubtitleFormat(id: String?) {
        subtitleSelectionRevision++
        selectedTrackFormatId = id
    }
    var showSubtitlesPanel by remember { mutableStateOf(false) }
    var hasTriedVideoOnlyFallback by remember { mutableStateOf(false) } // Prevent retry loops
    var hasActiveSubtitleSources by remember { mutableStateOf(false) } // Track if subtitles were actually added to merge

    var previous by remember(providerName, providerUrl, parentUrl) { mutableStateOf<PlayerNextEpisode?>(null) }
    var seekFeedback by remember { mutableStateOf<Pair<String, Long>?>(null) }
    LaunchedEffect(seekFeedback) { if (seekFeedback != null) { delay(700); seekFeedback = null } }
    var next by remember(providerName, providerUrl, parentUrl) { mutableStateOf<PlayerNextEpisode?>(null) }
    fun requestEpisode(episode: PlayerNextEpisode?, auto: Boolean = false) {
        episode ?: return
        if (nextDispatched) return
        nextDispatched = true
        nextCountdown = null
        onNextEpisode(episode.url, episode.title, episode.season, episode.number, auto)
    }

    fun requestNextEpisode(auto: Boolean = false) = requestEpisode(next, auto)

    var skipSegments by remember(providerName, providerUrl, parentUrl) { mutableStateOf<List<SkipSegment>>(emptyList()) }
    var skippedSegment by remember(providerName, providerUrl) { mutableStateOf<SkipSegment?>(null) }
    LaunchedEffect(providerName, providerUrl, parentUrl, isEpisode, seasonName, episodeNumber, duration) {
        skipSegments = emptyList()
        if (duration <= 0 || providerName.isBlank() || (isEpisode && parentUrl.isBlank())) return@LaunchedEffect
        val found = withContext(Dispatchers.IO) {
            val detail = CinelabBridge.loadDetail(context, providerName, if (isEpisode) parentUrl else providerUrl)
                ?: return@withContext emptyList()
            val position = if (isEpisode) com.cinelab.ui.screens.detail.episodePosition(detail.seasons, providerUrl) else null
            val season = parseSeasonNumber(seasonName)
                ?: position?.first?.let { parseSeasonNumber(detail.seasons[it].name) }
            val number = episodeNumber ?: position?.let { detail.seasons[it.first].episodes[it.second].number }
            val anime = detail.typeLabel?.contains("anime", true) == true || detail.typeLabel?.equals("OVA", true) == true
            SkipSegmentsRepository.get(SkipLookup(detail, isEpisode, season ?: if (anime) 1 else null, number, duration))
        }
        skipSegments = found
    }
    LaunchedEffect(currentPosition, skippedSegment) {
        val skipped = skippedSegment
        if (skipped != null && (currentPosition < skipped.startMs || currentPosition >= skipped.endMs)) skippedSegment = null
    }

    LaunchedEffect(providerName, providerUrl, parentUrl, isEpisode, nextEpisodeResolver) {
        next = null
        previous = null
        if (isEpisode && parentUrl.isNotEmpty()) {
            next = withContext(Dispatchers.IO) {
                if (nextEpisodeResolver != null) nextEpisodeResolver.resolve(providerName, providerUrl, parentUrl)
                else {
                    val detail = CinelabBridge.loadDetail(context, providerName, parentUrl)
                    val episode = detail?.let { com.cinelab.ui.screens.detail.nextEpisode(it.seasons, providerUrl) }
                    val prior = detail?.let { com.cinelab.ui.screens.detail.previousEpisode(it.seasons, providerUrl) }
                    // Compose state is updated after returning to the main thread below.
                    if (prior?.url != null) {
                        val priorSeason = detail?.seasons?.firstOrNull { row -> row.episodes.any { it.url == prior.url } }?.name
                        withContext(Dispatchers.Main.immediate) {
                            previous = PlayerNextEpisode(prior.url, "${detail?.title.orEmpty()} - ${prior.title ?: "Episode ${prior.number}"}", priorSeason, prior.number)
                        }
                    }
                    if (episode?.url != null) {
                        val season = detail?.seasons?.firstOrNull { row -> row.episodes.any { it.url == episode.url } }?.name
                        PlayerNextEpisode(episode.url, "${detail?.title.orEmpty()} - ${episode.title ?: "Episode ${episode.number}"}", season, episode.number)
                    } else null
                }
            }
        }
    }

    var extractionRetry by remember(providerName, providerUrl) { mutableIntStateOf(0) }
    // Extract links on mount and explicit retry.
    LaunchedEffect(providerName, providerUrl, isEpisode, linkExtractor, extractionRetry) {
        // Log only extraction type, not provider name (unvalidated data)
        android.util.Log.d("DesktopPlayer", "Extracting links (isEpisode=$isEpisode)")
        isExtracting = true
        extractionError = null
        
        val start = SystemClock.elapsedRealtime()
        val extractedLinks = try {
            if (tryBackupSource != null) kotlinx.coroutines.withTimeoutOrNull(15_000L) {
                withContext(Dispatchers.IO) { linkExtractor.extract(providerName, providerUrl, isEpisode) }
            } else withContext(Dispatchers.IO) { linkExtractor.extract(providerName, providerUrl, isEpisode) }
        } catch (e: CancellationException) { throw e } catch (e: Exception) {
            // Exception messages can contain URLs, tokens and headers. Log only the class.
            android.util.Log.w("DesktopPlayer", "Extractor failed: ${e.javaClass.simpleName.replace(Regex("[^A-Za-z0-9_.$]"), "")}")
            null
        }
        onExtractionFinished?.invoke(!extractedLinks.isNullOrEmpty(), SystemClock.elapsedRealtime() - start)

        if (extractedLinks.isNullOrEmpty()) {
            tryingBackupSource = true
            val navigated = tryBackupSource?.invoke() == true
            if (!navigated) {
                extractionError = "No playable sources found"
                isExtracting = false
                tryingBackupSource = false
            }
        } else {

            links = extractedLinks.sortedByDescending { it.quality }
            currentLinkIndex = 0
            providerSubtitleTracks = links.first().subtitles
            isExtracting = false
            android.util.Log.d("DesktopPlayer", "Got ${links.size} links, ${providerSubtitleTracks.size} provider subtitle tracks")
        }
    }

    // Create ExoPlayer with track selector for subtitle/audio selection
    val trackSelector = remember { DefaultTrackSelector(context) }
    val exoPlayer = remember {
        // SingleSampleMediaSource supplies raw subtitle samples. Media3 1.9
        // disables render-time decoding by default, so explicitly enable the
        // compatibility path until these sources can be migrated to parsed cues
        // without losing per-subtitle headers and nonfatal load-error behavior.
        val renderers = object : androidx.media3.exoplayer.DefaultRenderersFactory(context) {
            override fun buildTextRenderers(
                context: android.content.Context,
                output: androidx.media3.exoplayer.text.TextOutput,
                outputLooper: android.os.Looper,
                extensionRendererMode: Int,
                out: java.util.ArrayList<androidx.media3.exoplayer.Renderer>,
            ) {
                val renderer = androidx.media3.exoplayer.text.TextRenderer(output, outputLooper)
                @Suppress("DEPRECATION")
                renderer.experimentalSetLegacyDecodingEnabled(true)
                out.add(renderer)
            }
        }
        ExoPlayer.Builder(context, renderers)
            .setTrackSelector(trackSelector)
            .build()
    }

    LaunchedEffect(introBlocking, exoPlayer) {
        if (!introBlocking && exoPlayer.mediaItemCount > 0) exoPlayer.play()
    }

    // Session files are parsed independently of provider tracks so adding one does
    // not rebuild the video source or disturb audio selection and playback state.
    var sessionTracks by remember { mutableStateOf(SessionSubtitleTracks()) }
    val sessionSubtitles = remember { mutableStateMapOf<Long, LoadedSessionSubtitle>() }
    var selectedSessionSubtitle by remember { mutableStateOf<Long?>(null) }
    var sessionOffsetUs by remember { mutableLongStateOf(0L) }
    var subtitlePositionRevision by remember { mutableLongStateOf(0L) }
    var subtitleInputError by remember { mutableStateOf<String?>(null) }
    var showSubtitleUrlDialog by remember { mutableStateOf(false) }
    var subtitleUrlInput by remember { mutableStateOf("") }
    var subtitleLoading by remember { mutableStateOf(false) }
    val subtitleViewRef = remember { arrayOfNulls<androidx.media3.ui.SubtitleView>(1) }
    LaunchedEffect(playerSubtitleSize, playerSubtitleColor) {
        subtitleViewRef[0]?.apply {
            setFractionalTextSize(playerSubtitleSize.fraction)
            setStyle(androidx.media3.ui.CaptionStyleCompat(playerSubtitleColor.argb, 0x99000000.toInt(),
                android.graphics.Color.TRANSPARENT, androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                android.graphics.Color.BLACK, null))
        }
    }

    fun addSessionSubtitle(address: String) {
        if (subtitleLoading) return
        subtitleInputError = null
        subtitleLoading = true
        scope.launch {
            try {
                val result = withContext(Dispatchers.IO) { loadSessionSubtitle(context, address) }
                result.fold(onSuccess = { loaded ->
                    val id = sessionTracks.nextId
                    sessionSubtitles[id] = loaded
                    sessionTracks = sessionTracks.add(loaded.uri, loaded.label, loaded.mimeType)
                    selectedSessionSubtitle = id
                    selectSubtitleFormat(null)
                    trackSelector.parameters = trackSelector.buildUponParameters()
                        .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_TEXT)
                        .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, true).build()
                    showSubtitleUrlDialog = false
                    subtitleUrlInput = ""
                }, onFailure = {
                    subtitleInputError = "Could not load subtitle. Check the address or choose a valid SRT or VTT file."
                })
            } finally {
                subtitleLoading = false
            }
        }
    }

    val subtitleDocumentPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        (activity as? com.cinelab.ui.CinelabActivity)?.subtitlePickerOpen = false
        activity?.let { if (WindowStateManager.isPlayerActive()) setPlayerAutoPip(it, true) }
        if (uri != null) addSessionSubtitle(uri.toString())
    }

    // Resolve cues by playback position, not wall-clock delay: seeks, pause, speed
    // and offset changes all query the same decoded subtitle timeline.
    LaunchedEffect(selectedSessionSubtitle, sessionOffsetUs, isPlaying, subtitlePositionRevision) {
        onPlayerThread {
            val selected = selectedSessionSubtitle ?: return@onPlayerThread
            val subtitle = sessionSubtitles[selected]?.subtitle ?: return@onPlayerThread
            while (true) {
                val positionUs = exoPlayer.currentPosition.coerceAtLeast(0L) * 1000L
                val cues = sessionCuesAt(subtitle, positionUs, sessionOffsetUs)
                subtitleViewRef[0]?.setCues(cues)
                if (!isPlaying) break
                delay(50)
            }
        }
    }

    // Function to query actual Media3 subtitle tracks
    fun updateMedia3SubtitleTracks() {
        val tracks = exoPlayer.currentTracks
        
        // Collect all tracks in a list (not keyed by TrackGroup to avoid structural equality issues)
        data class RawTrack(
            val group: androidx.media3.common.TrackGroup,
            val trackIndex: Int,
            val language: String?,
            val label: String?,
            val formatId: String?,
            val isSelected: Boolean,
            val baseLabel: String
        )
        
        val rawTracks = mutableListOf<RawTrack>()
        
        // First pass: collect all tracks with their metadata
        for (group in tracks.groups) {
            if (group.type == androidx.media3.common.C.TRACK_TYPE_TEXT) {
                for (trackIndex in 0 until group.length) {
                    val format = group.getTrackFormat(trackIndex)
                    val formatId = format.id ?: "subtitle_${System.identityHashCode(group.mediaTrackGroup)}_${trackIndex}_${format.language ?: "unknown"}"
                    val isSelected = group.isTrackSelected(trackIndex)
                    val baseLabel = format.label ?: format.language?.uppercase() ?: "Unknown"
                    
                    rawTracks.add(
                        RawTrack(
                            group = group.mediaTrackGroup,
                            trackIndex = trackIndex,
                            language = format.language,
                            label = format.label,
                            formatId = formatId,
                            isSelected = isSelected,
                            baseLabel = baseLabel
                        )
                    )
                }
            }
        }
        
        // Second pass: count occurrences of each base label
        val labelCounts = mutableMapOf<String, Int>()
        for (track in rawTracks) {
            labelCounts[track.baseLabel] = (labelCounts[track.baseLabel] ?: 0) + 1
        }
        
        // Third pass: build final list with unique display labels
        val usedLabels = mutableSetOf<String>() // Track all used labels to ensure uniqueness
        val labelIndices = mutableMapOf<String, Int>() // Current index for each colliding label
        val subtitleTracksList = mutableListOf<TrackInfo>()
        
        for (track in rawTracks) {
            val displayLabel = if ((labelCounts[track.baseLabel] ?: 0) > 1) {
                // Multiple tracks with same base label - add numbered suffix
                var index = (labelIndices[track.baseLabel] ?: 0) + 1
                var candidate = "${track.baseLabel} ($index)"
                
                // Ensure the generated label doesn't collide with existing labels
                while (candidate in usedLabels) {
                    index++
                    candidate = "${track.baseLabel} ($index)"
                }
                
                labelIndices[track.baseLabel] = index
                candidate
            } else {
                // Single track with this label - use as-is, but ensure uniqueness
                var candidate = track.baseLabel
                var suffix = 1
                while (candidate in usedLabels) {
                    candidate = "${track.baseLabel} ($suffix)"
                    suffix++
                }
                candidate
            }
            
            usedLabels.add(displayLabel)
            
            subtitleTracksList.add(
                TrackInfo(
                    mediaTrackGroup = track.group,
                    trackIndex = track.trackIndex,
                    language = track.language,
                    label = track.label,
                    formatId = track.formatId,
                    isSelected = track.isSelected,
                    displayLabel = displayLabel
                )
            )
        }
        
        media3SubtitleTracks = subtitleTracksList
        android.util.Log.d("DesktopPlayer", "Found ${media3SubtitleTracks.size} Media3 subtitle tracks")
    }

    fun updateAudioTracks(tracks: Tracks) {
        val result = mutableListOf<TrackInfo>()
        for (group in tracks.groups) {
            if (group.type != androidx.media3.common.C.TRACK_TYPE_AUDIO) continue
            for (index in 0 until group.length) {
                if (!group.isTrackSupported(index)) continue
                val format = group.getTrackFormat(index)
                val base = format.label ?: format.language?.uppercase() ?: "Audio"
                result.add(TrackInfo(group.mediaTrackGroup, index, format.language, format.label,
                    format.id, group.isTrackSelected(index), "$base (${result.size + 1})"))
            }
        }
        audioTracks = result
        if (result.size < 2) showAudioPanel = false
    }

    // Function to check if any text track is currently selected (from snapshot)
    fun isAnyTextTrackSelected(): Boolean {
        return media3SubtitleTracks.any { it.isSelected }
    }

    // Function to rebuild source without subtitles (fallback for period mismatch)
    fun rebuildSourceVideoOnly(seekPositionMs: Long, wasPlaying: Boolean) {
        if (links.isEmpty()) {
            hasError = true
            errorMessage = "No sources available"
            return
        }
        
        val link = links.getOrNull(currentLinkIndex)
        if (link == null) {
            hasError = true
            errorMessage = "Current source not available"
            return
        }
        
        android.util.Log.d("DesktopPlayer", "Rebuilding source without subtitles")
        
        // Update state: no longer have active subtitle sources after rebuild
        hasActiveSubtitleSources = false
        
        try {
            // Disable text tracks via trackSelector (clear overrides first)
            trackSelector.parameters = trackSelector.buildUponParameters()
                .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_TEXT)
                .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, true)
                .build()
            
            val mediaSourceFactory = DefaultMediaSourceFactory(
                playerDataSourceFactory(context, link.headers, link.referer)
            )
            val mediaItem = MediaItem.fromUri(link.url)
            val videoOnlySource = mediaSourceFactory.createMediaSource(mediaItem)
            
            exoPlayer.setMediaSource(videoOnlySource)
            exoPlayer.prepare()
            if (seekPositionMs > 0) {
                exoPlayer.seekTo(seekPositionMs)
            }
            // Preserve play/pause state
            exoPlayer.playWhenReady = wasPlaying
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.e("DesktopPlayer", "Failed to rebuild video-only source: ${e.javaClass.simpleName}")
            // Try next source on rebuild failure
            if (currentLinkIndex < links.size - 1) {
                android.util.Log.d("DesktopPlayer", "Rebuild failed, trying next source...")
                hasTriedVideoOnlyFallback = false
                currentLinkIndex++
            } else {
                hasError = true
                errorMessage = "Failed to rebuild source"
            }
        }
    }

    // Add listener once, not on every source change
    DisposableEffect(exoPlayer) {
        // Media3 SingleSampleMediaPeriod reports terminal errors with wasCanceled=true;
        // normal loader cancellations are delivered to onLoadCanceled instead.
        val requests = mutableMapOf<Long, Pair<Long, String>>()
        val analyticsListener = object : androidx.media3.exoplayer.analytics.AnalyticsListener {
            override fun onLoadStarted(
                eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                loadEventInfo: androidx.media3.exoplayer.source.LoadEventInfo,
                mediaLoadData: androidx.media3.exoplayer.source.MediaLoadData,
            ) {
                val id = mediaLoadData.trackFormat?.id ?: return
                if (id == selectedTrackFormatId) requests[loadEventInfo.loadTaskId] = subtitleSelectionRevision to id
            }
            override fun onLoadCanceled(
                eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                loadEventInfo: androidx.media3.exoplayer.source.LoadEventInfo,
                mediaLoadData: androidx.media3.exoplayer.source.MediaLoadData,
            ) { requests.remove(loadEventInfo.loadTaskId) }
            override fun onLoadCompleted(
                eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                loadEventInfo: androidx.media3.exoplayer.source.LoadEventInfo,
                mediaLoadData: androidx.media3.exoplayer.source.MediaLoadData,
            ) { requests.remove(loadEventInfo.loadTaskId) }
            override fun onLoadError(
                eventTime: androidx.media3.exoplayer.analytics.AnalyticsListener.EventTime,
                loadEventInfo: androidx.media3.exoplayer.source.LoadEventInfo,
                mediaLoadData: androidx.media3.exoplayer.source.MediaLoadData,
                error: java.io.IOException,
                wasCanceled: Boolean,
            ) {
                if (!wasCanceled) return // Media3 is retrying this request.
                val started = requests.remove(loadEventInfo.loadTaskId)
                if (!isActiveSubtitleFailure(started, subtitleSelectionRevision, selectedTrackFormatId, wasCanceled)) return
                android.util.Log.w("DesktopPlayer", "Active subtitle load failed: ${error.javaClass.simpleName}")
                selectSubtitleFormat(null)
                trackSelector.parameters = trackSelector.buildUponParameters()
                    .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_TEXT)
                    .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, true).build()
                Toast.makeText(context, "Subtitle could not be loaded", Toast.LENGTH_SHORT).show()
            }
        }
        exoPlayer.addAnalyticsListener(analyticsListener)

        val listener = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                playbackState = state
                if (state != Player.STATE_ENDED) autoNextCancelled = false
                isLoading = state == Player.STATE_BUFFERING
                if (state == Player.STATE_READY) {
                    hasError = false
                    // Query actual Media3 subtitle tracks
                    updateMedia3SubtitleTracks()
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                val sanitizedMessage = error.message?.replace(Regex("https?://[^\\s]+"), "[URL_REDACTED]") ?: "Unknown error"
                android.util.Log.e("DesktopPlayer", "Playback error: ${error.errorCodeName}: $sanitizedMessage")

                // Walk the cause chain to check for period-count mismatch from MergingMediaSource.
                // Subtitle load errors are now handled by AnalyticsListener.onLoadError +
                // setTreatLoadErrorsAsNonFatal, so they no longer reach onPlayerError.
                var cause: Throwable? = error.cause
                var isPeriodMismatch = false
                while (cause != null) {
                    if (cause is androidx.media3.exoplayer.source.MergingMediaSource.IllegalMergeException) {
                        if (cause.reason == androidx.media3.exoplayer.source.MergingMediaSource.IllegalMergeException.REASON_PERIOD_COUNT_MISMATCH) {
                            isPeriodMismatch = true
                        }
                    }
                    cause = cause.cause
                }

                // If period mismatch and subtitles were merged and haven't tried fallback yet,
                // rebuild without subtitles.
                if (isPeriodMismatch && hasActiveSubtitleSources && !hasTriedVideoOnlyFallback) {
                    android.util.Log.w("DesktopPlayer", "Period count mismatch, falling back to video-only")
                    hasTriedVideoOnlyFallback = true
                    selectSubtitleFormat(null)

                    val currentPositionMs = exoPlayer.currentPosition
                    val wasPlaying = exoPlayer.playWhenReady
                    rebuildSourceVideoOnly(currentPositionMs, wasPlaying)
                    return
                }

                // Video source error — try next source on failure.
                if (currentLinkIndex < links.size - 1) {
                    android.util.Log.d("DesktopPlayer", "Trying next source...")
                    hasTriedVideoOnlyFallback = false
                    currentLinkIndex++
                } else {
                    hasError = true
                    errorMessage = "All sources failed. Last error: ${error.errorCodeName}"
                }
            }

            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
                subtitlePositionRevision++
                if (reason == Player.DISCONTINUITY_REASON_SEEK && playbackState == Player.STATE_ENDED) {
                    autoNextCancelled = true
                }
            }
            
            override fun onTracksChanged(tracks: Tracks) {
                updateMedia3SubtitleTracks()
                updateAudioTracks(tracks)
            }
        }
        exoPlayer.addListener(listener)
        onDispose {
            exoPlayer.removeListener(listener)
            exoPlayer.removeAnalyticsListener(analyticsListener)
        }
    }
    
    // Load video when link changes
    LaunchedEffect(currentLinkIndex, links) {
        onPlayerThread {
            val link = links.getOrNull(currentLinkIndex)
            if (link == null) {
                if (currentLinkIndex != 0) currentLinkIndex = 0
                return@onPlayerThread
            }

            // Log only index, not provider-supplied name (unvalidated data)
            android.util.Log.d("DesktopPlayer", "Playing: source index $currentLinkIndex of ${links.size}")
        
            // Update subtitle tracks from new source
            providerSubtitleTracks = link.subtitles
            selectSubtitleFormat(null) // Reset subtitle selection to "Off"
            media3SubtitleTracks = emptyList() // Clear Media3 tracks until player is ready
            hasTriedVideoOnlyFallback = false // Reset fallback flag for new source
            hasActiveSubtitleSources = false // Will be set true if subtitles are successfully merged
        
            // Disable subtitles by default on source change
            trackSelector.parameters = trackSelector.buildUponParameters()
                .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_TEXT)
                .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, true)
                .build()
        
            hasError = false
            isLoading = true
        
            try {
                val mediaSourceFactory = DefaultMediaSourceFactory(
                    playerDataSourceFactory(context, link.headers, link.referer)
                )
            
                // Create video media source
                val mediaItem = MediaItem.fromUri(link.url)
                val videoMediaSource = mediaSourceFactory.createMediaSource(mediaItem)
            
                // Create subtitle media sources with error handling
                val subtitleMediaSources = providerSubtitleTracks.mapIndexedNotNull { index, subtitle ->
                    try {
                        // Parse URL and extract path for MIME type detection
                        val uri = android.net.Uri.parse(subtitle.url)
                        val path = uri.path?.lowercase() ?: ""
                    
                        // Detect MIME type from path extension (not query parameters).
                        // Also scan the full URL for format hints (some providers use
                        // extensionless URLs like /download/subformat-vtt/fileid).
                        // When the format cannot be determined, skip the track and report
                        // it as unsupported — do NOT guess SRT, which would cause Media3
                        // to fail at parse time with a misleading error.
                        val fullUrl = subtitle.url.lowercase()
                        val mimeType: String? = when {
                            path.endsWith(".vtt") -> "text/vtt"
                            path.endsWith(".srt") -> "application/x-subrip"
                            path.endsWith(".ass") || path.endsWith(".ssa") -> "text/x-ssa"
                            path.endsWith(".ttml") || path.endsWith(".xml") -> "application/ttml+xml"
                            // URL-path hints for extensionless URLs
                            fullUrl.contains("/vtt") || fullUrl.contains("subformat=vtt") -> "text/vtt"
                            fullUrl.contains("/srt") || fullUrl.contains("subformat=srt") -> "application/x-subrip"
                            fullUrl.contains(".ass") || fullUrl.contains(".ssa") -> "text/x-ssa"
                            else -> null // Unknown format — will be skipped below
                        }

                        if (mimeType == null) {
                            android.util.Log.w("DesktopPlayer",
                                "Unsupported subtitle format for track $index — skipping (URL path has no recognisable extension)")
                            return@mapIndexedNotNull null
                        }
                    
                        // Generate a distinct ID for each external subtitle to help Media3 distinguish them
                        // Use mapIndexedNotNull index to ensure uniqueness even for duplicate entries
                        val subtitleId = "ext_subtitle_$index"
                    
                        val subtitleConfig = SubtitleConfiguration.Builder(uri)
                            .setId(subtitleId)
                            .setLanguage(subtitle.language)
                            .setMimeType(mimeType)
                            .build()
                    
                        // Log subtitle ID for testing (privacy-safe: no URLs, headers, or unvalidated provider data)
                        // ID contains index, mimeType is generated by our code - both safe to log
                        android.util.Log.d("DesktopPlayer", "External subtitle: id=$subtitleId, mimeType=$mimeType")
                    
                        val subtitleDataSourceFactory = DefaultHttpDataSource.Factory().apply {
                            subtitle.headers?.let { headers ->
                                if (headers.isNotEmpty()) setDefaultRequestProperties(headers)
                            }
                        }
                    
                        SingleSampleMediaSource.Factory(subtitleDataSourceFactory)
                            .createMediaSource(subtitleConfig, androidx.media3.common.C.TIME_UNSET)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        android.util.Log.w("DesktopPlayer", "Failed to create subtitle source: ${e.javaClass.simpleName}")
                        null // Skip this subtitle track
                    }
                }
            
                android.util.Log.d("DesktopPlayer", "Created ${subtitleMediaSources.size} subtitle sources out of ${providerSubtitleTracks.size} provider tracks")

                // Merge video and subtitle sources using varargs
                // If merging fails (e.g., period count mismatch), fall back to video-only
                val mergedSource = if (subtitleMediaSources.isNotEmpty()) {
                    try {
                        MergingMediaSource(
                            *(listOf(videoMediaSource) + subtitleMediaSources).toTypedArray()
                        ).also {
                            hasActiveSubtitleSources = true // Subtitles were successfully added to merge
                        }
                    } catch (e: Exception) {
                        android.util.Log.w("DesktopPlayer", "Failed to merge subtitle sources, using video-only: ${e.javaClass.simpleName}")
                        hasActiveSubtitleSources = false // Merge failed, no active subtitle sources
                        videoMediaSource
                    }
                } else {
                    hasActiveSubtitleSources = false // No subtitle sources created
                    videoMediaSource
                }
            
                // Read history on IO before starting this source, so an old read cannot seek a new source.

                val savedProgress = progressLookup.await()

                exoPlayer.setMediaSource(mergedSource)

                exoPlayer.prepare()
                exoPlayer.playWhenReady = !introBlocking

                // Restore saved watch position (continue watching)
                if (savedProgress != null) {
                    val (savedPos, savedDur) = savedProgress
                    // Only restore if position is meaningful and not near the end (> 95% watched = start over)
                    if (savedPos > 0L && (savedDur <= 0L || savedPos.toDouble() / savedDur < 0.95)) {
                        exoPlayer.seekTo(savedPos)
                        android.util.Log.d("DesktopPlayer", "Restored watch position: ${savedPos / 1000}s / ${savedDur / 1000}s")
                    }
                }
            
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {

                val sanitizedMessage = e.message?.replace(Regex("https?://[^\\s]+"), "[URL_REDACTED]") ?: "Unknown error"
                android.util.Log.e("DesktopPlayer", "Failed to load: $sanitizedMessage")
                hasError = true
                errorMessage = "Failed to load: ${e.javaClass.simpleName}"
            }
        }
    }

    // Update position periodically and save continue watching progress
    LaunchedEffect(Unit) {
        onPlayerThread {
            var lastSaveTimeMs = 0L
            while (true) {
                currentPosition = exoPlayer.currentPosition
                duration = exoPlayer.duration.coerceAtLeast(0)
                bufferedPosition = exoPlayer.bufferedPosition

                // Preference and storage are read on the ordered IO worker, at most once per window.
                val now = SystemClock.elapsedRealtime()
                if (rememberProgress && currentPosition > 0L && (now - lastSaveTimeMs) > 10_000L) {
                    lastSaveTimeMs = now
                    PlayerProgressSaver.submit(context, PlayerProgressSnapshot(
                        providerUrl, providerName, title, posterUrl.takeIf { it.isNotBlank() },
                        isEpisode, parentUrl, currentPosition, duration,
                    ))
                }

                delay(500)
            }
        }
    }

    val playerPanelOpen = showSettingsPanel || showSourcesPanel || showAudioPanel || showSubtitlesPanel ||
        showDownloadDialog || showSubtitleUrlDialog || isInPip
    // Opening any panel dismisses the countdown for this end event, rather than restarting it on close.
    LaunchedEffect(playerPanelOpen, playbackState) {
        if (playerPanelOpen && playbackState == Player.STATE_ENDED) autoNextCancelled = true
    }
    LaunchedEffect(playbackState, isEpisode, autoNextEnabled, next?.url, playerPanelOpen, autoNextCancelled, nextDispatched) {
        onPlayerThread {
            if (!shouldStartAutoNext(playbackState == Player.STATE_ENDED, isEpisode, autoNextEnabled,
                    next != null, playerPanelOpen, autoNextCancelled, nextDispatched)) {
                nextCountdown = null
                return@onPlayerThread
            }
            try {
                var remaining = 5
                nextCountdown = remaining
                while (remaining > 0) {
                    delay(1_000)
                    remaining = nextCountdownSecond(remaining)
                    nextCountdown = remaining
                }
                requestNextEpisode(auto = true)
            } finally {
                nextCountdown = null
            }
        }
    }

    // Auto-hide controls
    LaunchedEffect(showControls, isPlaying, showAudioPanel, showSubtitlesPanel, showSourcesPanel, showSettingsPanel, showSubtitleUrlDialog, showDownloadDialog) {
        if (showControls && isPlaying && !showAudioPanel && !showSubtitlesPanel && !showSourcesPanel && !showSettingsPanel && !showSubtitleUrlDialog && !showDownloadDialog) {
            delay(4000)
            showControls = false
        }
    }

    // Fullscreen handling - controls immersive mode and display cutout, orientation is always landscape
    LaunchedEffect(isFullscreen, initialStateCaptured) {
        activity?.let { act ->
            // Update cutout mode and reapply window attributes
            // Only change if we captured the original value (prevent race with DisposableEffect)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                previousCutoutMode?.let { cutoutMode ->
                    val attrs = act.window.attributes
                    attrs.layoutInDisplayCutoutMode = if (isFullscreen)
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES else cutoutMode
                    act.window.attributes = attrs
                }
            }
            
            // Control system UI visibility for immersive mode
            // Only change state if we successfully captured the original state
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                act.window.insetsController?.let { controller ->
                    // Check if we captured visibility states
                    val canRestoreVisibility = previousStatusBarVisible != null &&
                                               previousNavBarVisible != null &&
                                               previousCaptionBarVisible != null
                    // Check if we captured behavior
                    val canRestoreBehavior = previousSystemBarsBehavior != null
                    
                    if (isFullscreen) {
                        // Only hide bars if we can restore them later
                        if (canRestoreVisibility) {
                            controller.hide(android.view.WindowInsets.Type.statusBars())
                            controller.hide(android.view.WindowInsets.Type.navigationBars())
                            controller.hide(android.view.WindowInsets.Type.captionBar())
                        }
                        // Only change behavior if we can restore it later
                        if (canRestoreBehavior) {
                            controller.systemBarsBehavior =
                                android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                        }
                    } else {
                        // Only show bars if we captured their original state
                        if (canRestoreVisibility) {
                            if (previousStatusBarVisible == true) {
                                controller.show(android.view.WindowInsets.Type.statusBars())
                            }
                            if (previousNavBarVisible == true) {
                                controller.show(android.view.WindowInsets.Type.navigationBars())
                            }
                            if (previousCaptionBarVisible == true) {
                                controller.show(android.view.WindowInsets.Type.captionBar())
                            }
                        }
                        // Only restore behavior if we captured it
                        previousSystemBarsBehavior?.let { controller.systemBarsBehavior = it }
                    }
                }
            } else {
                @Suppress("DEPRECATION")
                act.window.decorView.systemUiVisibility = if (isFullscreen) {
                    (android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                            or android.view.View.SYSTEM_UI_FLAG_FULLSCREEN
                            or android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
                } else {
                    (android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                            or android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION)
                }
            }
        }
    }

    // Helper function to capture system UI state (requires insets/controller)
    // Returns true if all required state was captured, false otherwise
    // Never overwrites already-captured values to preserve original state
    fun captureSystemUIState(act: Activity): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // For Android 11+, requires both insets and controller
            val insets = act.window.decorView.rootWindowInsets
            val controller = act.window.insetsController
            
            if (insets != null && controller != null) {
                // Only capture if not already captured (preserve original values)
                if (previousStatusBarVisible == null) {
                    previousStatusBarVisible = insets.isVisible(android.view.WindowInsets.Type.statusBars())
                }
                if (previousNavBarVisible == null) {
                    previousNavBarVisible = insets.isVisible(android.view.WindowInsets.Type.navigationBars())
                }
                if (previousCaptionBarVisible == null) {
                    previousCaptionBarVisible = insets.isVisible(android.view.WindowInsets.Type.captionBar())
                }
                if (previousSystemBarsBehavior == null) {
                    previousSystemBarsBehavior = controller.systemBarsBehavior
                }
                return true
            }
            return false
        } else {
            // For older versions, capture systemUiVisibility flags
            @Suppress("DEPRECATION")
            if (previousSystemUiVisibility == 0) {
                previousSystemUiVisibility = act.window.decorView.systemUiVisibility
            }
            return true
        }
    }

    // Orientation and system UI handling - save previous state on entry, restore on exit
    DisposableEffect(Unit) {
        // Notify manager that player is now active
        WindowStateManager.onPlayerActive()
        activity?.let { setPlayerAutoPip(it, true) }
        
        fun applySnapshot(snapshot: PlayerWindowSnapshot) {
            previousOrientation = snapshot.orientation
            previousCutoutMode = snapshot.cutout
            previousSystemUiVisibility = snapshot.systemUi
            previousStatusBarVisible = snapshot.status
            previousNavBarVisible = snapshot.navigation
            previousCaptionBarVisible = snapshot.caption
            previousSystemBarsBehavior = snapshot.behavior
            initialStateCaptured = snapshot.captured
        }
        activity?.let { act ->
            val snapshot = WindowStateManager.playerWindow(act).acquire {
                previousOrientation = act.requestedOrientation
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    previousCutoutMode = act.window.attributes.layoutInDisplayCutoutMode
                }
                initialStateCaptured = captureSystemUIState(act)
                PlayerWindowSnapshot(previousOrientation, previousCutoutMode, previousSystemUiVisibility,
                    previousStatusBarVisible, previousNavBarVisible, previousCaptionBarVisible,
                    previousSystemBarsBehavior, initialStateCaptured)
            }
            applySnapshot(snapshot)
        }

        // Set landscape immediately when player opens
        activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        
        onDispose {
            // Capture player state on Main; storage and preferences run after disposal on IO.
            try {
                val finalPos = exoPlayer.currentPosition
                val finalDur = exoPlayer.duration.coerceAtLeast(0)
                if (rememberProgress && finalPos > 0L) {
                    PlayerProgressSaver.submit(context, PlayerProgressSnapshot(
                        providerUrl, providerName, title, posterUrl.takeIf { it.isNotBlank() },
                        isEpisode, parentUrl, finalPos, finalDur,
                    ))
                }
            } catch (_: Exception) {
                // Best-effort save — don't block exit.
            }

            // Notify manager that player is no longer active
            WindowStateManager.onPlayerInactive()

            exoPlayer.release()
            // Overlapping destinations share one snapshot; only the last player restores it.
            activity?.let { act ->
                val snapshot = WindowStateManager.playerWindow(act).release()
                if (snapshot == null) return@let
                setPlayerAutoPip(act, false)
                applySnapshot(snapshot)
                // Restore orientation
                act.requestedOrientation = previousOrientation
                
                // Restore cutout mode and reapply window attributes (only if captured)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    previousCutoutMode?.let { cutoutMode ->
                        val attrs = act.window.attributes
                        attrs.layoutInDisplayCutoutMode = cutoutMode
                        act.window.attributes = attrs
                    }
                }
                
                // Restore system UI state (requires controller availability)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    val controller = act.window.insetsController
                    
                    if (controller != null) {
                        // Restore systemBarsBehavior only if captured
                        previousSystemBarsBehavior?.let { behavior ->
                            controller.systemBarsBehavior = behavior
                        }
                        
                        // Restore status bar visibility only if captured
                        previousStatusBarVisible?.let { visible ->
                            if (visible) {
                                controller.show(android.view.WindowInsets.Type.statusBars())
                            } else {
                                controller.hide(android.view.WindowInsets.Type.statusBars())
                            }
                        }
                        
                        // Restore navigation bar visibility only if captured
                        previousNavBarVisible?.let { visible ->
                            if (visible) {
                                controller.show(android.view.WindowInsets.Type.navigationBars())
                            } else {
                                controller.hide(android.view.WindowInsets.Type.navigationBars())
                            }
                        }
                        
                        // Restore caption bar visibility only if captured
                        previousCaptionBarVisible?.let { visible ->
                            if (visible) {
                                controller.show(android.view.WindowInsets.Type.captionBar())
                            } else {
                                controller.hide(android.view.WindowInsets.Type.captionBar())
                            }
                        }
                        
                        // Clear pending restoration only if we successfully captured and restored
                        // the original state. Otherwise, keep fallback pending for later recovery.
                        if (initialStateCaptured) {
                            WindowStateManager.clearPendingRestoration()
                        }
                    } else {
                        // Controller unavailable on exit - use WindowStateManager fallback
                        // Home screen will check and restore when it becomes visible
                        WindowStateManager.restoreWindowState(act)
                    }
                } else {
                    @Suppress("DEPRECATION")
                    act.window.decorView.systemUiVisibility = previousSystemUiVisibility
                    // For older Android versions, clear pending if we had captured state
                    if (initialStateCaptured) {
                        WindowStateManager.clearPendingRestoration()
                    }
                }
            }
        }
    }

    // Retry capturing system UI state if it failed (e.g., insets not yet available)
    // Note: This uses bounded retries (~3.1s total). If state becomes available after
    // this window, immersive mode will be skipped for this session. A callback-based
    // approach (e.g., OnApplyWindowInsetsListener) could remove this limitation but
    // requires more complex lifecycle management.
    LaunchedEffect(initialStateCaptured) {
        if (!initialStateCaptured) {
            activity?.let { act ->
                // Retry capture with exponential backoff
                // captureSystemUIState() preserves already-captured values
                var retryDelay = 100L
                val maxRetries = 5
                var attempt = 0
                
                while (!initialStateCaptured && attempt < maxRetries) {
                    delay(retryDelay)
                    initialStateCaptured = captureSystemUIState(act)
                    if (initialStateCaptured) {
                        WindowStateManager.playerWindow(act).update(PlayerWindowSnapshot(
                            previousOrientation, previousCutoutMode, previousSystemUiVisibility,
                            previousStatusBarVisible, previousNavBarVisible, previousCaptionBarVisible,
                            previousSystemBarsBehavior, true))
                    }
                    retryDelay *= 2
                    attempt++
                }
            }
        }
    }

    LaunchedEffect(isInPip) {
        if (isInPip) {
            showSettingsPanel = false
            showSourcesPanel = false
            showSubtitlesPanel = false
            showAudioPanel = false
            showDownloadDialog = false
        } else {
            showControls = true
        }
    }

    BackHandler {
        if (nextCountdown != null) {
            autoNextCancelled = true
            nextCountdown = null
        } else if (showDownloadDialog) {
            showDownloadDialog = false
        } else if (showSettingsPanel) {
            showSettingsPanel = false
        } else if (showAudioPanel) {
            showAudioPanel = false
        } else if (showSubtitlesPanel) {
            showSubtitlesPanel = false
        } else if (showSourcesPanel) {
            showSourcesPanel = false
        } else {
            // Don't release the player here — the DisposableEffect.onDispose
            // handles saving progress and releasing in the correct order.
            // Releasing here would cause the disposal-time save to read from
            // an already-released player (position = 0 or exception).
            onBack()
        }
    }

    if (showDownloadDialog && !isInPip && canDownload) {
        DownloadPickerDialog(provider = providerName, url = downloadTitleUrl,
            initialEpisodeUrl = providerUrl.takeIf { isEpisode },
            onStarted = { confirmation ->
                showDownloadDialog = false
                Toast.makeText(context, confirmation, Toast.LENGTH_SHORT).show()
            }, onDismiss = { showDownloadDialog = false })
    }

    if (showSubtitleUrlDialog && !isInPip) {
        AlertDialog(
            onDismissRequest = { if (!subtitleLoading) showSubtitleUrlDialog = false },
            modifier = Modifier.liquidGlass(RoundedCornerShape(24.dp), panel = true),
            containerColor = Color.Transparent, titleContentColor = Color.White, textContentColor = Color.White,
            title = { Text("Add subtitle URL") },
            text = {
                Column {
                    OutlinedTextField(value = subtitleUrlInput, onValueChange = { subtitleUrlInput = it; subtitleInputError = null },
                        label = { Text("SRT or VTT URL") }, singleLine = true)
                    subtitleInputError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                }
            },
            confirmButton = { TextButton(enabled = !subtitleLoading, onClick = {
                if (!validSubtitleUrl(subtitleUrlInput)) subtitleInputError = "Enter a valid HTTP or HTTPS URL."
                else addSessionSubtitle(subtitleUrlInput.trim())
            }) { Text(if (subtitleLoading) "Loading…" else "Add") } },
            dismissButton = { TextButton(enabled = !subtitleLoading, onClick = { showSubtitleUrlDialog = false }) { Text("Cancel") } },
        )
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF050403))
    ) {
        if (showIntro) {
            PreRollIntro(finishImmediately = isInPip, onFinished = { showIntro = false; introBlocking = false })
            return
        }

        // Extracting state
        if (isExtracting) {
            if (!isInPip) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        CircularProgressIndicator(color = Color(0xFFE50914), strokeWidth = 4.dp)
                        Text(if (tryingBackupSource) "Trying backup source…" else "Finding sources...", color = Color.White.copy(alpha = 0.7f), fontSize = 14.sp)
                    }
                }
            }
            return
        }

        // Extraction error
        val currentExtractionError = extractionError
        if (currentExtractionError != null) {
            if (!isInPip) {
                Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        Icon(CinelabIcons.Error, contentDescription = null, tint = Color(0xFFE50914), modifier = Modifier.size(64.dp))
                        Text(text = currentExtractionError, color = Color.White, fontSize = 16.sp)
                        Text("Provider: $providerName", color = Color.White.copy(alpha = 0.8f))
                        Text(if (isBackupAttempt) "Backup sources were tried; no further backups are available."
                            else "No backup sources available.", color = Color.White.copy(alpha = 0.7f))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Button(onClick = onBack) { Text("Go Back") }
                            Button(onClick = { extractionRetry++ }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE50914))) { Text("Retry") }
                        }
                    }
                }
            }
            return
        }

        // Video surface
        AndroidView(
            factory = { ctx ->
                androidx.media3.ui.PlayerView(ctx).apply {
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    useController = false
                    player = exoPlayer
                    resizeMode = androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_FIT
                    // Ensure the subtitle view is visible and configured.
                    // PlayerView creates a SubtitleView by default, but we set
                    // a transparent background and some padding for readability.
                    subtitleViewRef[0] = subtitleView
                    subtitleView?.setBackgroundColor(android.graphics.Color.TRANSPARENT)
                    subtitleView?.setPadding(16, 0, 16, 48)
                    subtitleView?.setApplyEmbeddedStyles(false)
                    subtitleView?.setFractionalTextSize(playerSubtitleSize.fraction)
                    subtitleView?.setStyle(androidx.media3.ui.CaptionStyleCompat(
                        playerSubtitleColor.argb, 0x99000000.toInt(), android.graphics.Color.TRANSPARENT,
                        androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_OUTLINE, android.graphics.Color.BLACK, null
                    ))
                }
            },
            modifier = Modifier
                .fillMaxSize()
                .testTag("desktop-player-video")
                .semantics {
                    onClick(label = "Toggle player controls") {
                        if (!isInPip && !playerPanelOpen) { showControls = !showControls; true } else false
                    }
                }
                .pointerInput(isInPip, playerPanelOpen) {
                    detectTapGestures(
                        onTap = { if (!isInPip && !playerPanelOpen) showControls = !showControls },
                        onDoubleTap = { position ->
                            if (!isInPip && !playerPanelOpen) {
                                val backwards = position.x < size.width / 2f
                                val target = if (backwards) (exoPlayer.currentPosition - 10_000L).coerceAtLeast(0L)
                                    else seekForwardTarget(exoPlayer.currentPosition, exoPlayer.duration, 10)
                                exoPlayer.seekTo(target)
                                seekFeedback = (if (backwards) "−10s" else "+10s") to SystemClock.elapsedRealtime()
                            }
                        },
                    )
                }
        )

        seekFeedback?.let { (label, _) ->
            Box(Modifier.align(if (label.startsWith("−")) Alignment.CenterStart else Alignment.CenterEnd)
                .padding(horizontal = 48.dp).liquidGlass(CircleShape).padding(20.dp)) {
                Text(label, color = Color.White, fontWeight = FontWeight.Bold)
            }
        }

        // Loading spinner
        if (isLoading && !hasError && !isInPip) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = Color(0xFFE50914), strokeWidth = 4.dp)
            }
        }

        // Error state
        if (hasError && !isInPip) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Icon(CinelabIcons.Error, contentDescription = null, tint = Color(0xFFE50914), modifier = Modifier.size(64.dp))
                    Text(text = errorMessage.ifEmpty { "Playback failed" }, color = Color.White, fontSize = 16.sp)
                    Button(onClick = onBack, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE50914))) {
                        Text("Go Back")
                    }
                }
            }
        }

        nextCountdown?.let { remaining ->
            if (!isInPip && !playerPanelOpen) {
                Column(Modifier.align(Alignment.CenterEnd).padding(end = 24.dp).zIndex(3f)
                    .liquidGlass(RoundedCornerShape(16.dp), panel = true).padding(14.dp)
                    .testTag("auto-next-countdown"), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Next episode in ${remaining}s", color = Color.White, fontWeight = FontWeight.SemiBold)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PlayerPill("Play now", primary = true) { requestNextEpisode(auto = true) }
                        PlayerPill("Cancel") { autoNextCancelled = true; nextCountdown = null }
                    }
                }
            }
        }

        if (!isInPip && !hasError && !isExtracting && extractionError == null) {
            SkipSegmentPills(skipSegments, skippedSegment, currentPosition, duration,
                playbackState == Player.STATE_ENDED,
                modifier = Modifier.align(Alignment.BottomEnd).navigationBarsPadding().displayCutoutPadding()
                    .padding(end = 16.dp, bottom = if (showControls) 120.dp else 24.dp).zIndex(4f),
            ) { segment ->
                skippedSegment = segment
                if (segment.kind == SkipKind.OUTRO && isEpisode && autoNextEnabled && next != null) requestNextEpisode(auto = true)
                else exoPlayer.seekTo(segment.endMs)
            }
        }

        // Controls overlay
        AnimatedVisibility(
            visible = showControls && !isInPip && !hasError && !isExtracting && extractionError == null,
            enter = fadeIn(),
            exit = fadeOut()
        ) {
            BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                val panelMaxHeight = (maxHeight - 80.dp).coerceAtLeast(96.dp)
                // Top gradient
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(130.dp)
                        .background(Brush.verticalGradient(colors = listOf(Color(0xB8050403), Color.Transparent)))
                )

                // Bottom gradient
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(180.dp)
                        .align(Alignment.BottomCenter)
                        .background(Brush.verticalGradient(colors = listOf(Color.Transparent, Color(0xC7050403))))
                )

                // Header is intentionally limited to navigation and global player actions.
                Row(
                    modifier = Modifier.fillMaxWidth().statusBarsPadding().displayCutoutPadding()
                        .padding(horizontal = 12.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    PlayerIconButton(CinelabIcons.ArrowBack, "Back", onClick = onBack)
                    androidx.compose.foundation.Image(
                        painter = androidx.compose.ui.res.painterResource(com.lagradost.cloudstream3.R.drawable.cinelab_brand),
                        contentDescription = "Cinelab logo", modifier = Modifier.size(28.dp),
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(title, color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (subtitle.isNotEmpty()) Text(subtitle, color = Color.LightGray, fontSize = 10.sp,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (activity != null && canEnterPlayerPip(Build.VERSION.SDK_INT, supportsPlayerPip(activity), true)) {
                        PlayerIconButton(CinelabIcons.PiP, "Picture in picture") {
                            if (!enterPlayerPip(activity)) Toast.makeText(context, "Picture-in-picture is unavailable", Toast.LENGTH_SHORT).show()
                        }
                    }
                    if (canDownload) PlayerIconButton(CinelabIcons.Download, "Download") {
                        showSettingsPanel = false; showSourcesPanel = false
                        showAudioPanel = false; showSubtitlesPanel = false
                        showDownloadDialog = true
                    }
                    PlayerIconButton(CinelabIcons.Settings, "Player settings") {
                        showSettingsPanel = !showSettingsPanel
                        if (showSettingsPanel) { showSourcesPanel = false; showAudioPanel = false; showSubtitlesPanel = false }
                    }
                }

                Row(Modifier.align(Alignment.Center), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                    PlayerIconButton(CinelabIcons.PreviousEpisode, "Previous episode", enabled = isEpisode && previous != null) { requestEpisode(previous) }
                    PlayerIconButton(if (isPlaying) CinelabIcons.Pause else CinelabIcons.PlayArrow,
                        if (isPlaying) "Pause" else "Play", primary = true) {
                        if (isPlaying) exoPlayer.pause() else exoPlayer.play()
                    }
                    PlayerIconButton(CinelabIcons.NextEpisode, "Next episode", enabled = isEpisode && next != null) { requestNextEpisode() }
                }

                // Sources panel
                AnimatedVisibility(
                    visible = showSourcesPanel,
                    modifier = Modifier
                        .zIndex(1f).align(Alignment.TopEnd)
                        .padding(top = 70.dp, end = 18.dp),
                    enter = slideInHorizontally(initialOffsetX = { it }) + fadeIn(),
                    exit = slideOutHorizontally(targetOffsetX = { it }) + fadeOut()
                ) {
                    Card(
                        modifier = Modifier.width(320.dp).heightIn(max = 400.dp).liquidGlass(RoundedCornerShape(12.dp), panel = true),
                        colors = CardDefaults.cardColors(containerColor = Color.Transparent),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text("Sources", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(bottom = 8.dp))
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                items(links.size) { index ->
                                    val link = links.getOrNull(index) ?: return@items
                                    val isSelected = index == currentLinkIndex
                                    Surface(
                                        onClick = {
                                            currentLinkIndex = index
                                            showSourcesPanel = false
                                        },
                                        color = if (isSelected) Color(0x38E50914) else Color.Transparent,
                                        shape = RoundedCornerShape(8.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth().padding(10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            if (isSelected) {
                                                Icon(CinelabIcons.CheckCircle, contentDescription = null, tint = Color(0xFFE50914), modifier = Modifier.size(18.dp))
                                            }
                                            Column(modifier = Modifier.weight(1f)) {
                                                Text(link.name, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                                Text(
                                                    when {
                                                        link.quality > 0 -> "${link.quality}p"
                                                        else -> link.type
                                                    },
                                                    color = Color.White.copy(alpha = 0.5f),
                                                    fontSize = 11.sp
                                                )
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // Subtitles panel
                AnimatedVisibility(
                    visible = showSubtitlesPanel,
                    modifier = Modifier
                        // Bottom controls are composed later; keep subtitle rows
                        // above them for both drawing and pointer hit testing.
                        .zIndex(1f)
                        .align(Alignment.TopEnd)
                        .padding(top = 70.dp, end = 18.dp),
                    enter = slideInHorizontally(initialOffsetX = { it }) + fadeIn(),
                    exit = slideOutHorizontally(targetOffsetX = { it }) + fadeOut()
                ) {
                    Card(
                        modifier = Modifier.width(320.dp).heightIn(max = 400.dp).liquidGlass(RoundedCornerShape(12.dp), panel = true),
                        colors = CardDefaults.cardColors(containerColor = Color.Transparent),
                        shape = RoundedCornerShape(12.dp)
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text("Subtitles", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold, modifier = Modifier.padding(bottom = 8.dp))
                            LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                item {
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        TextButton(colors = playerPillColors(), shape = RoundedCornerShape(50), enabled = !subtitleLoading, onClick = {
                                            subtitleInputError = null
                                            (activity as? com.cinelab.ui.CinelabActivity)?.subtitlePickerOpen = true
                                            activity?.let { setPlayerAutoPip(it, false) }
                                            try {
                                                subtitleDocumentPicker.launch(arrayOf("*/*"))
                                            } catch (_: android.content.ActivityNotFoundException) {
                                                (activity as? com.cinelab.ui.CinelabActivity)?.subtitlePickerOpen = false
                                                activity?.let { setPlayerAutoPip(it, true) }
                                                subtitleInputError = "No document picker is available."
                                            }
                                        }) { Text("Add file", color = Color.White) }
                                        TextButton(colors = playerPillColors(), shape = RoundedCornerShape(50), enabled = !subtitleLoading, onClick = {
                                            subtitleInputError = null
                                            showSubtitleUrlDialog = true
                                        }) { Text("Add URL", color = Color.White) }
                                    }
                                    if (subtitleLoading) Text("Loading subtitle…", color = Color.White)
                                    subtitleInputError?.let { Text(it, color = Color(0xFFFFA2A2), fontSize = 12.sp) }
                                }
                                if (selectedSessionSubtitle != null) item {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        TextButton(colors = playerPillColors(), shape = RoundedCornerShape(50), onClick = { sessionOffsetUs = (sessionOffsetUs - 500_000L).coerceAtLeast(-30_000_000L) }) { Text("−0.5s") }
                                        Text("File offset: ${sessionOffsetUs / 1_000_000f}s", color = Color.White, fontSize = 11.sp)
                                        TextButton(colors = playerPillColors(), shape = RoundedCornerShape(50), onClick = { sessionOffsetUs = (sessionOffsetUs + 500_000L).coerceAtMost(30_000_000L) }) { Text("+0.5s") }
                                    }
                                }
                                items(sessionTracks.tracks.size) { sessionIndex ->
                                    val session = sessionTracks.tracks.getOrNull(sessionIndex) ?: return@items
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        TextButton(modifier = Modifier.weight(1f), onClick = {
                                            selectedSessionSubtitle = session.id
                                            selectSubtitleFormat(null)
                                            trackSelector.parameters = trackSelector.buildUponParameters()
                                                .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_TEXT)
                                                .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, true).build()
                                        }) {
                                            Text((if (selectedSessionSubtitle == session.id) "✓ " else "") + session.label,
                                                color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        }
                                        TextButton(colors = playerPillColors(), shape = RoundedCornerShape(50), onClick = {
                                            if (selectedSessionSubtitle == session.id) {
                                                selectedSessionSubtitle = null
                                                subtitleViewRef[0]?.setCues(emptyList())
                                            }
                                            sessionSubtitles.remove(session.id)
                                            sessionTracks = sessionTracks.remove(session.id)
                                        }) { Text("Remove") }
                                    }
                                }
                                // "Off" option
                                item {
                                    // Derive selected state from whether any text track is actually selected
                                    val isSelected = selectedSessionSubtitle == null && !isAnyTextTrackSelected()
                                    Surface(
                                        onClick = {
                                            selectedSessionSubtitle = null
                                            subtitleViewRef[0]?.setCues(emptyList())
                                            selectSubtitleFormat(null)
                                            // Disable all subtitle tracks by clearing overrides and disabling track type
                                            trackSelector.parameters = trackSelector.buildUponParameters()
                                                .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_TEXT)
                                                .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, true)
                                                .build()
                                            showSubtitlesPanel = false
                                        },
                                        color = if (isSelected) Color(0x38E50914) else Color.Transparent,
                                        shape = RoundedCornerShape(8.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth().padding(10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            if (isSelected) {
                                                Icon(CinelabIcons.CheckCircle, contentDescription = null, tint = Color(0xFFE50914), modifier = Modifier.size(18.dp))
                                            }
                                            Text("Off", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                        }
                                    }
                                }
                                
                                // Media3 subtitle tracks (both embedded and external)
                                items(media3SubtitleTracks.size) { index ->
                                    val track = media3SubtitleTracks.getOrNull(index) ?: return@items
                                    // Use selection state from snapshot (updated by onTracksChanged)
                                    val isSelected = track.isSelected
                                    Surface(
                                        onClick = {
                                            // Find the group by reference (not by index) and validate
                                            val tracks = exoPlayer.currentTracks
                                            val group = tracks.groups.firstOrNull { it.mediaTrackGroup === track.mediaTrackGroup }
                                            if (group != null && group.type == androidx.media3.common.C.TRACK_TYPE_TEXT && track.trackIndex in 0 until group.length) {
                                                // Switch away from the independent session track before enabling Media3 text.
                                                selectedSessionSubtitle = null
                                                subtitleViewRef[0]?.setCues(emptyList())
                                                val override = TrackSelectionOverride(
                                                    track.mediaTrackGroup,
                                                    listOf(track.trackIndex)
                                                )
                                                selectSubtitleFormat(track.formatId)
                                                trackSelector.parameters = trackSelector.buildUponParameters()
                                                    .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_TEXT, false)
                                                    .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_TEXT)
                                                    .addOverride(override)
                                                    .build()
                                            } else {
                                                // Log only track index, not displayLabel (provider-derived)
                                                android.util.Log.w("DesktopPlayer", "Track group not found or index invalid for track $index, refreshing track list")
                                                // Refresh the track list since it's stale
                                                updateMedia3SubtitleTracks()
                                            }
                                            showSubtitlesPanel = false
                                        },
                                        color = if (isSelected) Color(0x38E50914) else Color.Transparent,
                                        shape = RoundedCornerShape(8.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth().padding(10.dp),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            if (isSelected) {
                                                Icon(CinelabIcons.CheckCircle, contentDescription = null, tint = Color(0xFFE50914), modifier = Modifier.size(18.dp))
                                            }
                                            Column(modifier = Modifier.weight(1f)) {
                                                // Use displayLabel which includes numbered suffix for same-language tracks
                                                Text(track.displayLabel, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                AnimatedVisibility(
                    visible = showAudioPanel,
                    modifier = Modifier.zIndex(1f).align(Alignment.TopEnd).padding(top = 70.dp, end = 18.dp),
                    enter = slideInHorizontally(initialOffsetX = { it }) + fadeIn(),
                    exit = slideOutHorizontally(targetOffsetX = { it }) + fadeOut(),
                ) {
                    Card(modifier = Modifier.width(320.dp).heightIn(max = 400.dp).liquidGlass(RoundedCornerShape(12.dp), panel = true),
                        colors = CardDefaults.cardColors(containerColor = Color.Transparent),
                        shape = RoundedCornerShape(12.dp)) {
                        Column(Modifier.padding(14.dp)) {
                            Text("Audio tracks", color = Color.White, fontWeight = FontWeight.Bold)
                            LazyColumn {
                                items(audioTracks.size) { index ->
                                    val track = audioTracks.getOrNull(index) ?: return@items
                                    Surface(onClick = {
                                        val group = exoPlayer.currentTracks.groups.firstOrNull {
                                            it.mediaTrackGroup === track.mediaTrackGroup &&
                                                it.type == androidx.media3.common.C.TRACK_TYPE_AUDIO
                                        }
                                        if (group != null && track.trackIndex in 0 until group.length && group.isTrackSupported(track.trackIndex)) {
                                            trackSelector.parameters = trackSelector.buildUponParameters()
                                                .setTrackTypeDisabled(androidx.media3.common.C.TRACK_TYPE_AUDIO, false)
                                                .clearOverridesOfType(androidx.media3.common.C.TRACK_TYPE_AUDIO)
                                                .addOverride(TrackSelectionOverride(group.mediaTrackGroup, listOf(track.trackIndex)))
                                                .build()
                                        } else updateAudioTracks(exoPlayer.currentTracks)
                                        showAudioPanel = false
                                    }, color = if (track.isSelected) Color(0x38E50914) else Color.Transparent,
                                        shape = RoundedCornerShape(8.dp)) {
                                        Text(track.displayLabel, modifier = Modifier.fillMaxWidth().padding(12.dp), color = Color.White)
                                    }
                                }
                            }
                        }
                    }
                }

                AnimatedVisibility(
                    visible = showSettingsPanel,
                    modifier = Modifier.zIndex(2f).align(Alignment.TopEnd).statusBarsPadding()
                        .displayCutoutPadding().padding(top = 56.dp, end = 12.dp),
                    enter = fadeIn(), exit = fadeOut(),
                ) {
                    Card(modifier = Modifier.width(320.dp).heightIn(max = panelMaxHeight).testTag("player-settings-panel").liquidGlass(RoundedCornerShape(16.dp), panel = true),
                        colors = CardDefaults.cardColors(containerColor = Color.Transparent),
                        shape = RoundedCornerShape(16.dp)) {
                        LazyColumn(Modifier.padding(horizontal = 10.dp).testTag("player-settings-list"), contentPadding = PaddingValues(top = 10.dp, bottom = 18.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            item { Text("Player settings", color = Color.White, fontWeight = FontWeight.Bold) }
                            item {
                                Text("Playback speed", color = Color.White)
                                FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f).forEach { speed ->
                                        PlayerPill("${speed}×", primary = playbackSpeed == speed) {
                                            playbackSpeed = speed
                                            exoPlayer.playbackParameters = PlaybackParameters(speed)
                                        }
                                    }
                                }
                            }
                            item {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("Subtitle size", modifier = Modifier.weight(1f), color = Color.White)
                                    PlayerPill(playerSubtitleSize.label) {
                                        playerSubtitleSize = SubtitleSize.entries[(playerSubtitleSize.ordinal + 1) % SubtitleSize.entries.size]
                                        subtitleAppearance.subtitleSize = playerSubtitleSize
                                    }
                                }
                            }
                            item {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Text("Subtitle colour", modifier = Modifier.weight(1f), color = Color.White)
                                    PlayerPill(playerSubtitleColor.label) {
                                        playerSubtitleColor = SubtitleColor.entries[(playerSubtitleColor.ordinal + 1) % SubtitleColor.entries.size]
                                        subtitleAppearance.subtitleColor = playerSubtitleColor
                                    }
                                }
                            }
                            item {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("Auto next episode", modifier = Modifier.weight(1f), color = Color.White)
                                    Switch(checked = autoNextEnabled, onCheckedChange = {
                                        autoNextEnabled = it; subtitleAppearance.autoNextEpisode = it
                                    }, modifier = Modifier.testTag("player-auto-next"))
                                }
                            }
                            item {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text("Remember playback position", modifier = Modifier.weight(1f), color = Color.White)
                                    Switch(checked = rememberPosition, onCheckedChange = {
                                        rememberPosition = it; CinelabBridge.setPref(context, "remember_pos", it)
                                    }, modifier = Modifier.testTag("player-remember-position"))
                                }
                            }
                            item {
                                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    PlayerPill("Subtitles") { showSettingsPanel = false; showSubtitlesPanel = true }
                                    if (audioTracks.size > 1) PlayerPill("Audio") { showSettingsPanel = false; showAudioPanel = true }
                                    if (links.size > 1) PlayerPill("Sources") { showSettingsPanel = false; showSourcesPanel = true }
                                }
                            }
                        }
                    }
                }

                // Bottom actions scroll on narrow landscape screens instead of shrinking hit targets.
                Column(modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .navigationBarsPadding().displayCutoutPadding().padding(horizontal = 16.dp, vertical = 4.dp)) {
                    SeekBar(currentPosition = currentPosition, duration = duration, bufferedPosition = bufferedPosition,
                        onSeek = { exoPlayer.seekTo(it) })
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(formatTime(currentPosition), color = Color.White, fontSize = 11.sp)
                        Text(formatTime(duration), color = Color.White, fontSize = 11.sp)
                    }
                    Row(modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (links.size > 1) PlayerPill("${links.size} sources") {
                            showSourcesPanel = !showSourcesPanel
                            if (showSourcesPanel) { showSubtitlesPanel = false; showAudioPanel = false; showSettingsPanel = false }
                        }
                        if (audioTracks.size > 1) PlayerPill("Audio") {
                            showAudioPanel = !showAudioPanel
                            if (showAudioPanel) { showSourcesPanel = false; showSubtitlesPanel = false; showSettingsPanel = false }
                        }
                        val selectedTrack = media3SubtitleTracks.find { it.isSelected }
                        val subtitleLabel = if (selectedSessionSubtitle != null) "Subtitles: File"
                            else if (selectedTrack == null) "Subtitles: Off" else "Subtitles: ${selectedTrack.displayLabel}"
                        PlayerPill(subtitleLabel) {
                            showSubtitlesPanel = !showSubtitlesPanel
                            if (showSubtitlesPanel) { showSourcesPanel = false; showAudioPanel = false; showSettingsPanel = false }
                        }
                        next?.let { PlayerPill("Next episode", primary = true) { requestNextEpisode() } }
                        PlayerPill("${playbackSpeed}×") {
                            playbackSpeed = when (playbackSpeed) {
                                0.5f -> 0.75f; 0.75f -> 1f; 1f -> 1.25f
                                1.25f -> 1.5f; 1.5f -> 2f; else -> 0.5f
                            }
                            exoPlayer.playbackParameters = PlaybackParameters(playbackSpeed)
                        }
                        PlayerIconButton(if (isMuted) CinelabIcons.VolumeOff else CinelabIcons.VolumeUp,
                            if (isMuted) "Unmute" else "Mute") {
                            isMuted = !isMuted; exoPlayer.volume = if (isMuted) 0f else volume
                        }
                        SlimPlayerSlider(value = if (isMuted) 0f else volume, onValueChange = { vol ->
                            volume = vol; isMuted = vol == 0f; exoPlayer.volume = vol
                        }, modifier = Modifier.width(84.dp))
                        PlayerIconButton(if (isFullscreen) CinelabIcons.FullscreenExit else CinelabIcons.Fullscreen, "Fullscreen") {
                            isFullscreen = !isFullscreen
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun SkipSegmentPills(segments: List<SkipSegment>, skipped: SkipSegment?, position: Long,
    duration: Long, ended: Boolean, modifier: Modifier = Modifier, onSkip: (SkipSegment) -> Unit) {
    Column(modifier = modifier) {
        listOf(SkipKind.INTRO to "Skip Intro", SkipKind.OUTRO to "Skip Outro").forEach { (kind, label) ->
            segments.firstOrNull { it.kind == kind && it != skipped && skipSegmentVisible(it, position, duration, ended) }
                ?.let { segment -> PlayerPill(label, modifier = Modifier.align(Alignment.End)) { onSkip(segment) } }
        }
    }
}

@Composable
private fun playerPillColors() = ButtonDefaults.textButtonColors(
    containerColor = Color(0x88141418), contentColor = Color.White,
    disabledContainerColor = Color(0x88303030), disabledContentColor = Color.Gray)

@Composable
private fun PlayerPill(text: String, modifier: Modifier = Modifier, primary: Boolean = false, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = modifier.defaultMinSize(minHeight = 40.dp).then(
            if (primary) Modifier else Modifier.liquidGlass(RoundedCornerShape(50))), shape = RoundedCornerShape(50),
        colors = if (primary) ButtonDefaults.textButtonColors(containerColor = Color(0xFFE50914), contentColor = Color.White)
            else ButtonDefaults.textButtonColors(containerColor = Color.Transparent, contentColor = Color.White),
        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp)) {
        Text(text, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
private fun PlayerIconButton(icon: androidx.compose.ui.graphics.vector.ImageVector, description: String,
    primary: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    IconButton(onClick = onClick, enabled = enabled, modifier = Modifier.size(if (primary) 56.dp else 48.dp)) {
        Box(Modifier.size(if (primary) 52.dp else 40.dp).then(
            if (primary) Modifier.clip(CircleShape).background(Color(0xFFE50914))
            else Modifier.liquidGlass(CircleShape)), contentAlignment = Alignment.Center) {
            Icon(icon, contentDescription = description, tint = Color.White.copy(alpha = if (enabled) 1f else 0.35f), modifier = Modifier.size(if (primary) 26.dp else 20.dp))
        }
    }
}

@Composable
private fun SeekBar(
    currentPosition: Long,
    duration: Long,
    bufferedPosition: Long,
    onSeek: (Long) -> Unit
) {
    val progress = if (duration > 0) (currentPosition.toFloat() / duration).coerceIn(0f, 1f) else 0f
    val buffered = if (duration > 0) (bufferedPosition.toFloat() / duration).coerceIn(0f, 1f) else 0f
    SlimPlayerSlider(value = progress, buffered = buffered, modifier = Modifier.fillMaxWidth(),
        onValueChange = { if (duration > 0) onSeek((it * duration).toLong()) })
}

@kotlin.OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SlimPlayerSlider(value: Float, onValueChange: (Float) -> Unit,
    modifier: Modifier = Modifier, buffered: Float = 0f) {
    Slider(value = value.coerceIn(0f, 1f), onValueChange = onValueChange, modifier = modifier,
        // Material measures the thumb with the slider's minimum touch height. Center the
        // visible dot within that measured area, rather than drawing at its top edge.
        thumb = {
            Box(Modifier.width(12.dp).height(48.dp), contentAlignment = Alignment.Center) {
                Box(Modifier.size(12.dp).testTag("player-slider-thumb").background(Color(0xFFE50914), CircleShape))
            }
        },
        track = {
            Box(Modifier.fillMaxWidth().height(4.dp).testTag("player-slider-track").clip(CircleShape).background(Color.White.copy(alpha = 0.16f))) {
                Box(Modifier.fillMaxWidth(buffered.coerceIn(0f, 1f)).fillMaxHeight().background(Color.White.copy(alpha = 0.35f)))
                Box(Modifier.fillMaxWidth(value.coerceIn(0f, 1f)).fillMaxHeight().background(Color(0xFFE50914)))
            }
        })
}

private fun formatTime(ms: Long): String {
    val totalSeconds = ms / 1000
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return if (hours > 0) {
        String.format("%d:%02d:%02d", hours, minutes, seconds)
    } else {
        String.format("%d:%02d", minutes, seconds)
    }
}
