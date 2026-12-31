package com.cinelab.ui.player

import android.view.View
import android.view.ViewGroup
import androidx.activity.compose.setContent
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.SnackbarHostState
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.click
import androidx.compose.ui.test.swipe
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextClearance
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.PlayerView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.cinelab.ui.CinelabActivity
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.theme.CinelabTheme
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith

/** Runs against a local server in the emulator; no third-party provider is contacted. */
@UnstableApi
@RunWith(AndroidJUnit4::class)
class DesktopPlayerPlaybackTest {
    @get:Rule val rule = createAndroidComposeRule<CinelabActivity>()
    private lateinit var server: MockWebServer
    private val extractionCount = AtomicInteger(0)
    private val videoRequest = AtomicReference<RecordedRequest>()
    private val brokenRequested = AtomicBoolean(false)
    private val validRequested = AtomicBoolean(false)
    private var originalIntroPreference = true

    @Before fun setUp() {
        originalIntroPreference = PlayerPreferences(rule.activity).playPreRollIntro
        PlayerPreferences(rule.activity).playPreRollIntro = false
        val bytes = InstrumentationRegistry.getInstrumentation().context.assets
            .open("cinelab-fixture.mp4").use { it.readBytes() }
        server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when (request.path?.substringBefore('?')) {
                    "/video.mp4" -> {
                        videoRequest.set(request)
                        val start = request.getHeader("Range")?.substringAfter("bytes=")
                            ?.substringBefore('-')?.toIntOrNull() ?: 0
                        if (start >= bytes.size) MockResponse().setResponseCode(416)
                        else MockResponse().setResponseCode(if (start == 0) 200 else 206)
                            .addHeader("Content-Type", "video/mp4")
                            .addHeader("Accept-Ranges", "bytes")
                            .apply { if (start > 0) addHeader("Content-Range", "bytes $start-${bytes.size - 1}/${bytes.size}") }
                            .setBody(Buffer().write(bytes, start, bytes.size - start))
                    }
                    "/valid.vtt" -> {
                        validRequested.set(true)
                        MockResponse().addHeader("Content-Type", "text/vtt")
                            .setBody("WEBVTT\n\n00:00:00.000 --> 00:00:30.000\nTest caption\n")
                    }
                    "/seek.vtt" -> MockResponse().addHeader("Content-Type", "text/vtt")
                        .setBody("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nFirst cue\n\n00:00:03.000 --> 00:00:04.000\nSecond cue\n")
                    "/missing.vtt" -> { brokenRequested.set(true); MockResponse().setResponseCode(404) }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
    }

    @After fun tearDown() {
        PlayerPreferences(rule.activity).playPreRollIntro = originalIntroPreference
        if (::server.isInitialized) server.shutdown()
    }

    private fun findPlayer(view: View): Player? {
        if (view is PlayerView) return view.player
        if (view is ViewGroup) for (index in 0 until view.childCount) {
            findPlayer(view.getChildAt(index))?.let { return it }
        }
        return null
    }

    private fun readPlayer(predicate: (Player) -> Boolean): Boolean {
        var result = false
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            findPlayer(rule.activity.window.decorView)?.let { result = predicate(it) }
        }
        return result
    }

    private fun awaitWithDiagnostics(timeoutMs: Long = 30_000, condition: () -> Boolean) {
        try {
            rule.waitUntil(timeoutMs, condition)
        } catch (failure: androidx.compose.ui.test.ComposeTimeoutException) {
            var state = -1
            var mediaItems = -1
            var ready = false
            InstrumentationRegistry.getInstrumentation().runOnMainSync {
                findPlayer(rule.activity.window.decorView)?.let {
                    state = it.playbackState
                    mediaItems = it.mediaItemCount
                    ready = it.playWhenReady
                }
            }
            throw AssertionError("TEST_STARTUP extraction=${extractionCount.get()} requests=${server.requestCount} state=$state items=$mediaItems ready=$ready", failure)
        }
    }

    private fun currentPosition(): Long {
        var position = -1L
        InstrumentationRegistry.getInstrumentation().runOnMainSync {
            position = findPlayer(rule.activity.window.decorView)?.currentPosition ?: -1L
        }
        return position
    }

    private fun openSubtitles() {
        // The player hides controls while playing; tapping the video restores them.
        if (rule.onAllNodesWithText("Subtitles:", substring = true).fetchSemanticsNodes().isEmpty()) {
            rule.onNodeWithTag("desktop-player-video").performClick()
        }
        rule.waitUntil(10_000) {
            rule.onAllNodesWithText("Subtitles:", substring = true).fetchSemanticsNodes().isNotEmpty()
        }
        rule.onNodeWithText("Subtitles:", substring = true).performClick()
        rule.onNodeWithText("Off").assertExists()
    }

    @Test fun sliderThumbAlignedAndTouchScrubbingWorksAtSeekAndVolumeWidths() {
        val current = mutableStateOf(0f)
        val sliderWidthState = mutableStateOf(320.dp)
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent { CinelabTheme {
                SlimPlayerSlider(current.value, { current.value = it },
                    Modifier.width(sliderWidthState.value).testTag("test-slider"), buffered = 0.7f)
            } }
        }
        for (sliderWidth in listOf(320.dp, 84.dp)) {
            rule.runOnIdle { sliderWidthState.value = sliderWidth }
            for (fraction in listOf(0f, 0.5f, 1f)) {
                rule.runOnIdle { current.value = fraction }
                val track = rule.onNodeWithTag("player-slider-track", useUnmergedTree = true)
                    .fetchSemanticsNode().boundsInRoot
                val thumb = rule.onNodeWithTag("player-slider-thumb", useUnmergedTree = true)
                    .fetchSemanticsNode().boundsInRoot
                assertEquals(track.center.y, thumb.center.y, 2f)
                assertEquals(track.left + track.width * fraction, thumb.center.x, 2f)
            }
            rule.onNodeWithTag("test-slider").performTouchInput { click(Offset(width * 0.25f, height / 2f)) }
            rule.runOnIdle { assertTrue("tap should seek", current.value in 0.1f..0.4f) }
            rule.onNodeWithTag("test-slider").performTouchInput {
                swipe(Offset(width * 0.25f, height / 2f), Offset(width * 0.8f, height / 2f))
            }
            rule.runOnIdle { assertTrue("drag should seek", current.value > 0.7f) }
        }
    }

    @Test fun introBuffersContentInParallelAndCanBeSkipped() {
        PlayerPreferences(rule.activity).playPreRollIntro = true
        val extractor = PlayerLinkExtractor { _, _, _ ->
            extractionCount.incrementAndGet()
            listOf(CinelabBridge.ExtractedLink(url = server.url("/video.mp4").toString(), name = "Test",
                referer = "", quality = 720, headers = emptyMap(), type = "mp4"))
        }
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent { CinelabTheme {
                DesktopPlayerScreen("test", "fresh-preroll", "Test", linkExtractor = extractor,
                    rememberProgress = false, onBack = {})
            } }
        }
        rule.waitUntil(10_000) { rule.onAllNodesWithTag("preroll-skip").fetchSemanticsNodes().isNotEmpty() }
        rule.waitUntil(4_000) { extractionCount.get() > 0 && server.requestCount > 0 }
        rule.onNodeWithTag("preroll-skip").performClick()
        rule.waitUntil(10_000) { readPlayer { it.playbackState == Player.STATE_READY && it.isPlaying } }
    }

    @Test fun skipPillsStayActionableWithControlsHidden() {
        val clicked = AtomicReference<SkipSegment>()
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent { CinelabTheme {
                // The regular controls are intentionally absent.
                var position by remember { mutableStateOf(5_000L) }
                SkipSegmentPills(listOf(SkipSegment(SkipKind.INTRO, 0, 10_000),
                    SkipSegment(SkipKind.OUTRO, 30_000, 39_000)), null, position, 40_000, false,
                    onSkip = { clicked.set(it); position = 35_000L })
            } }
        }
        rule.onNodeWithText("Skip Intro").assertExists().performClick()
        assertEquals(SkipKind.INTRO, clicked.get()?.kind)
        rule.onNodeWithText("Skip Outro").assertExists().performClick()
        assertEquals(SkipKind.OUTRO, clicked.get()?.kind)
    }

    @Test fun playerThreadRemainsMainAfterBackgroundWork() {
        val onMain = kotlinx.coroutines.runBlocking(kotlinx.coroutines.Dispatchers.Default) {
            onPlayerThread {
                kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) { Thread.yield() }
                android.os.Looper.myLooper() == android.os.Looper.getMainLooper()
            }
        }
        assertTrue(onMain)
    }

    @Test fun autoNextCanBeCancelledAndPlayedOnceAfterSeekingBack() {
        val prefs = PlayerPreferences(rule.activity.applicationContext)
        val previous = prefs.autoNextEpisode
        val calls = AtomicInteger(0)
        val extractor = PlayerLinkExtractor { _, _, _ -> listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        try {
            prefs.autoNextEpisode = true
            rule.activityRule.scenario.onActivity { activity ->
                activity.setContent { CinelabTheme {
                    DesktopPlayerScreen("test", "episode-1", "Test", isEpisode = true, parentUrl = "series",
                        linkExtractor = extractor, rememberProgress = false,
                        nextEpisodeResolver = PlayerNextEpisodeResolver { _, _, _ -> PlayerNextEpisode("episode-2", "Next", "1", 2) },
                        onNextEpisode = { _, _, _, _, _ -> calls.incrementAndGet() }, onBack = {})
                } }
            }
            awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY && it.duration > 0 } }
            readPlayer { it.seekTo(it.duration); true }
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("auto-next-countdown").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithText("Cancel").performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithTag("auto-next-countdown").fetchSemanticsNodes().isEmpty() }
            assertEquals(0, calls.get())
            readPlayer { it.seekTo(1_000); it.play(); true }
            awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY && it.currentPosition < it.duration - 2_000 } }
            readPlayer { it.seekTo(it.duration); true }
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("auto-next-countdown").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithText("Play now").performClick()
            rule.waitUntil(10_000) { calls.get() == 1 }
            assertEquals(1, calls.get())
        } finally {
            prefs.autoNextEpisode = previous
        }
    }

    @Test fun autoNextAdvancesAfterCountdownWithoutInteraction() {
        val prefs = PlayerPreferences(rule.activity.applicationContext)
        val previous = prefs.autoNextEpisode
        val calls = AtomicInteger(0)
        val extractor = PlayerLinkExtractor { _, _, _ -> listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        try {
            prefs.autoNextEpisode = true
            rule.activityRule.scenario.onActivity { activity ->
                activity.setContent { CinelabTheme {
                    DesktopPlayerScreen("test", "episode-1", "Test", isEpisode = true, parentUrl = "series",
                        linkExtractor = extractor, rememberProgress = false,
                        nextEpisodeResolver = PlayerNextEpisodeResolver { _, _, _ -> PlayerNextEpisode("episode-2", "Next", "1", 2) },
                        onNextEpisode = { _, _, _, _, _ -> calls.incrementAndGet() }, onBack = {})
                } }
            }
            awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY && it.duration > 0 } }
            readPlayer { it.seekTo(it.duration); true }
            awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_ENDED } }
            rule.waitUntil(15_000) { rule.onAllNodesWithTag("auto-next-countdown").fetchSemanticsNodes().isNotEmpty() }
            rule.waitUntil(15_000) { calls.get() == 1 }
            assertEquals(1, calls.get())
        } finally { prefs.autoNextEpisode = previous }
    }

    @Test fun playerDownloadDialogClosesBeforePlayerAndRequiresMetadata() {
        val extractor = PlayerLinkExtractor { _, _, _ -> extractionCount.incrementAndGet(); listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        val closed = AtomicBoolean(false)
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent { CinelabTheme {
                DesktopPlayerScreen("missing-provider", "test-title", "Test", linkExtractor = extractor,
                    rememberProgress = false, onBack = { closed.set(true) })
            } }
        }
        awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY } }
        if (rule.onAllNodesWithText("Subtitles:", substring = true).fetchSemanticsNodes().isEmpty()) {
            rule.onNodeWithTag("desktop-player-video").performClick()
        }
        awaitWithDiagnostics { rule.onAllNodesWithText("Subtitles:", substring = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithContentDescription("Download").performClick()
        awaitWithDiagnostics(10_000) { rule.onAllNodesWithText("Provider is not available. Enable its extension and try again.").fetchSemanticsNodes().isNotEmpty() }
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitUntil(10_000) { rule.onAllNodesWithText("Download source").fetchSemanticsNodes().isEmpty() }
        assertTrue(!closed.get())
    }

    @Test fun overlappingPlayersKeepLandscapeAndRestoreOriginalOrientation() {
        val extractor = PlayerLinkExtractor { _, _, _ -> extractionCount.incrementAndGet(); listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        val first = mutableStateOf(true)
        val second = mutableStateOf(false)
        var original = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        try {
            rule.activityRule.scenario.onActivity { activity ->
                original = activity.requestedOrientation
                activity.requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                activity.setContent { CinelabTheme {
                    if (first.value) DesktopPlayerScreen("test", "first", "First", linkExtractor = extractor, onBack = {})
                    if (second.value) DesktopPlayerScreen("test", "second", "Second", linkExtractor = extractor, onBack = {})
                } }
            }
            rule.waitForIdle()
            rule.runOnIdle { second.value = true }
            rule.waitForIdle()
            rule.runOnIdle { first.value = false }
            rule.waitForIdle()
            rule.activityRule.scenario.onActivity { activity ->
                assertEquals(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, activity.requestedOrientation)
            }
            rule.runOnIdle { second.value = false }
            rule.waitForIdle()
            rule.activityRule.scenario.onActivity { activity ->
                assertEquals(android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT, activity.requestedOrientation)
            }
        } finally {
            rule.activityRule.scenario.onActivity { it.requestedOrientation = original }
        }
    }

    @Test fun updatePromptWaitsForPlayerAndSkipStillAllowsManualCheck() {
        val preferences = androidx.preference.PreferenceManager.getDefaultSharedPreferences(rule.activity.applicationContext)
        val key = "cinelab_skipped_update_version"
        val previous = preferences.getString(key, null)
        val requests = java.util.concurrent.atomic.AtomicInteger()
        val checker = com.cinelab.ui.updates.AppUpdateChecker {
            requests.incrementAndGet()
            """[{"tag_name":"android-v999.0.0","body":"Release notes","assets":[]}]"""
        }
        try {
            preferences.edit().remove(key).commit()
            rule.activityRule.scenario.onActivity { activity ->
                activity.setContent {
                    var player by remember { mutableStateOf(true) }
                    CinelabTheme {
                        com.cinelab.ui.updates.UpdatePromptHost(player, remember { SnackbarHostState() }, checker) { check ->
                            Column {
                                TextButton(onClick = check) { Text("Check updates") }
                                TextButton(onClick = { player = false }) { Text("Leave player") }
                            }
                        }
                    }
                }
            }
            rule.onNodeWithText("Check updates").performClick()
            rule.waitForIdle()
            assertEquals("checks must wait until playback ends", 0, requests.get())
            assertTrue(rule.onAllNodesWithText("Update available: v999.0.0").fetchSemanticsNodes().isEmpty())
            rule.onNodeWithText("Leave player").performClick()
            rule.waitUntil(10_000) { requests.get() > 0 }
            rule.waitUntil(10_000) { rule.onAllNodesWithText("Update available: v999.0.0").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithText("Made With Love 💙 By SUBORNO").assertExists()
            rule.onNodeWithText("Skip version").performClick()
            assertEquals("999.0.0", preferences.getString(key, null))
            rule.onNodeWithText("Check updates").performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithText("Update available: v999.0.0").fetchSemanticsNodes().isNotEmpty() }
            // No asset is supplied by this fixture: the download fails closed and offers a fallback.
            rule.onNodeWithText("Download", substring = false).performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithText("Retry", substring = false).fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithText("Open in browser").assertExists()
            rule.onNodeWithText("Made With Love 💙 By SUBORNO").assertExists()
            rule.onNodeWithText("Close", substring = false).performClick()
            rule.onNodeWithText("Check updates").performClick()
            rule.waitUntil(10_000) { rule.onAllNodesWithText("Update available: v999.0.0").fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithText("Later").performClick()
        } finally {
            preferences.edit().apply { if (previous == null) remove(key) else putString(key, previous) }.commit()
        }
    }

    @Test fun playerSettingsLowerRowsAreClickableAndBackClosesPanelFirst() {
        val extractor = PlayerLinkExtractor { _, _, _ -> extractionCount.incrementAndGet(); listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        val context = rule.activity.applicationContext
        val preferences = PlayerPreferences(context)
        val originalColor = preferences.subtitleColor
        val originalRemember = CinelabBridge.getPref(context, "remember_pos", true)
        try {
            rule.activityRule.scenario.onActivity { activity ->
                activity.setContent {
                    var visible by remember { mutableStateOf(true) }
                    CinelabTheme {
                        if (visible) DesktopPlayerScreen("test", "settings", "Settings test", linkExtractor = extractor,
                            onBack = { visible = false }) else Text("Player closed")
                    }
                }
            }
            awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY } }
            rule.onNodeWithContentDescription("Player settings").performClick()
            rule.onNodeWithTag("player-settings-panel").assertExists()
            rule.onNodeWithTag("player-settings-list").performScrollToNode(hasText("Subtitle colour"))
            rule.onNodeWithText(originalColor.label).performClick()
            assertTrue(preferences.subtitleColor != originalColor)
            rule.onNodeWithTag("player-settings-list").performScrollToNode(hasText("Remember playback position"))
            rule.onNodeWithTag("player-remember-position").performClick()
            assertEquals(!originalRemember, CinelabBridge.getPref(context, "remember_pos", true))
            rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
            rule.waitUntil(10_000) { rule.onAllNodesWithText("Player settings").fetchSemanticsNodes().isEmpty() }
            assertTrue(rule.onAllNodesWithText("Player closed").fetchSemanticsNodes().isEmpty())
            rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
            rule.onNodeWithText("Player closed").assertExists()
        } finally {
            preferences.subtitleColor = originalColor
            CinelabBridge.setPref(context, "remember_pos", originalRemember)
        }
    }

    @Test fun pausedSessionSubtitleUpdatesOnSeekAndOffsetChange() {
        val extractor = PlayerLinkExtractor { _, _, _ -> extractionCount.incrementAndGet(); listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent { CinelabTheme {
                DesktopPlayerScreen("test", "paused-cues", "Test", linkExtractor = extractor, onBack = {})
            } }
        }
        awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY } }
        readPlayer { it.pause(); it.seekTo(500); true }
        openSubtitles()
        rule.onNodeWithText("Add URL").performClick()
        rule.onNodeWithText("SRT or VTT URL").performTextInput(server.url("/seek.vtt").toString())
        rule.onNodeWithText("Add", substring = false).performClick()
        rule.waitUntil(15_000) { rule.onAllNodesWithText("Subtitles: File").fetchSemanticsNodes().isNotEmpty() }

        fun subtitleTexts(): List<String> {
            var result = emptyList<String>()
            InstrumentationRegistry.getInstrumentation().runOnMainSync {
                fun find(view: View): PlayerView? {
                    if (view is PlayerView) return view
                    if (view is ViewGroup) for (index in 0 until view.childCount) {
                        find(view.getChildAt(index))?.let { return it }
                    }
                    return null
                }
                val subtitleView = find(rule.activity.window.decorView)?.subtitleView
                if (subtitleView != null) {
                    // Media3 1.9.3 exposes no public accessor for the rendered SubtitleView cues.
                    val field = androidx.media3.ui.SubtitleView::class.java.getDeclaredField("cues").apply { isAccessible = true }
                    @Suppress("UNCHECKED_CAST")
                    val cues = field.get(subtitleView) as? List<androidx.media3.common.text.Cue>
                    result = cues.orEmpty().mapNotNull { it.text?.toString() }
                }
            }
            return result
        }
        rule.waitUntil(10_000) { "First cue" in subtitleTexts() }
        readPlayer { it.seekTo(3200); true }
        rule.waitUntil(10_000) { "Second cue" in subtitleTexts() }
        rule.onNodeWithText("+0.5s").performScrollTo().performClick()
        rule.waitUntil(10_000) { subtitleTexts().isEmpty() }
        assertTrue(readPlayer { !it.isPlaying })
    }

    @Test fun finalWatchProgressIsSavedAfterPlayerCloses() {
        val url = "progress-final-${System.nanoTime()}"
        val extractor = PlayerLinkExtractor { _, _, _ -> extractionCount.incrementAndGet(); listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        val context = rule.activity.applicationContext
        val preferences = androidx.preference.PreferenceManager.getDefaultSharedPreferences(context)
        val existed = preferences.contains("remember_pos")
        val oldValue = preferences.getBoolean("remember_pos", true)
        try {
            preferences.edit().putBoolean("remember_pos", true).commit()
            rule.activityRule.scenario.onActivity { activity ->
                activity.setContent {
                    var visible by remember { mutableStateOf(true) }
                    CinelabTheme {
                        if (visible) DesktopPlayerScreen("test", url, "Test", linkExtractor = extractor,
                            onBack = { visible = false }) else Text("Player closed")
                    }
                }
            }
            try {
                awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY && it.currentPosition > 500 } }
            } catch (failure: Throwable) {
                var details = "valid=false position=-1 duration=-1 state=0 playing=false playWhenReady=false error=false errorCode=NONE cause=NONE"
                InstrumentationRegistry.getInstrumentation().runOnMainSync {
                    findPlayer(rule.activity.window.decorView)?.let { player ->
                        details = "valid=false position=${player.currentPosition} duration=${player.duration} state=${player.playbackState} " +
                            "playing=${player.isPlaying} playWhenReady=${player.playWhenReady} error=${player.playerError != null} " +
                            "errorCode=${player.playerError?.errorCodeName ?: "NONE"} cause=${player.playerError?.cause?.javaClass?.simpleName ?: "NONE"}"
                    }
                }
                throw AssertionError("TEST_DIAG $details", failure)
            }
            readPlayer { it.pause(); it.seekTo(12_000); true }
            rule.waitUntil(10_000) { readPlayer { it.currentPosition >= 12_000 } }
            rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
            rule.onNodeWithText("Player closed").assertExists()
            rule.waitUntil(10_000) { (CinelabBridge.getWatchProgress(url, "test")?.first ?: 0L) >= 12_000L }
        } finally {
            preferences.edit().apply { if (existed) putBoolean("remember_pos", oldValue) else remove("remember_pos") }.commit()
        }
    }

    @Test fun playback_headers_subtitles_and_back_navigation() {
        val url = server.url("/video.mp4").toString()
        val referer = "https://example.test/ref"
        val extractor = PlayerLinkExtractor { _, _, _ -> extractionCount.incrementAndGet(); listOf(CinelabBridge.ExtractedLink(
            url = url, name = "Test", referer = referer, quality = 720,
            headers = mapOf("X-Cinelab-Test" to "fixture"), type = "mp4",
            subtitles = listOf(
                CinelabBridge.SubtitleTrack(server.url("/valid.vtt").toString(), "en", null),
                CinelabBridge.SubtitleTrack(server.url("/missing.vtt").toString(), "fr", null),
            ),
        )) }
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent {
                var visible by remember { mutableStateOf(true) }
                CinelabTheme {
                    if (visible) DesktopPlayerScreen("test", "test", "Test", linkExtractor = extractor,
                        onBack = { visible = false }) else Text("Player closed")
                }
            }
        }
        awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY && it.currentPosition > 500 } }
        val request = videoRequest.get()
        assertNotNull(request)
        assertEquals(referer, request!!.getHeader("Referer"))
        assertEquals("fixture", request.getHeader("X-Cinelab-Test"))

        val beforeSubtitleSelection = currentPosition()
        openSubtitles()
        rule.onNodeWithText("EN").performClick()
        rule.waitUntil(10_000) { readPlayer { player -> player.currentTracks.groups.any { group ->
            group.type == C.TRACK_TYPE_TEXT && group.length > 0 && group.isTrackSelected(0) &&
                group.getTrackFormat(0).language == "en"
        } } }
        try {
            rule.waitUntil(10_000) { validRequested.get() }
        } catch (failure: Throwable) {
            // Only fixed-format booleans and numbers; no provider data or URLs.
            var details = "valid=${validRequested.get()} position=-1 duration=-1 state=0 playing=false playWhenReady=false error=false errorCode=NONE cause=NONE"
            var playerFailure: Throwable? = null
            InstrumentationRegistry.getInstrumentation().runOnMainSync {
                findPlayer(rule.activity.window.decorView)?.let { player ->
                    playerFailure = player.playerError
                    details = "valid=${validRequested.get()} position=${player.currentPosition} " +
                        "duration=${player.duration} state=${player.playbackState} playing=${player.isPlaying} " +
                        "playWhenReady=${player.playWhenReady} error=${player.playerError != null} " +
                        "errorCode=${player.playerError?.errorCodeName ?: "NONE"} " +
                        "cause=${player.playerError?.cause?.javaClass?.simpleName ?: "NONE"}"
                }
            }
            playerFailure?.let { failure.addSuppressed(it) }
            throw AssertionError("TEST_DIAG $details", failure)
        }
        rule.waitUntil(10_000) { readPlayer { player ->
            player.currentCues.cues.any { it.text?.toString()?.contains("Test caption") == true }
        } }
        assertTrue("subtitle selection must not restart playback", currentPosition() >= beforeSubtitleSelection - 500)
        openSubtitles()
        rule.onNodeWithText("Off").performClick()
        // The outgoing AnimatedVisibility still exposes its old semantics while
        // it exits. Wait for disposal before reopening and selecting a new row.
        rule.waitUntil(10_000) { rule.onAllNodesWithText("Off").fetchSemanticsNodes().isEmpty() }
        rule.waitUntil(10_000) { readPlayer { player -> player.currentTracks.groups.none { group ->
            group.type == C.TRACK_TYPE_TEXT && (0 until group.length).any { group.isTrackSelected(it) }
        } } }

        openSubtitles()
        rule.onNodeWithText("FR").performScrollTo().performClick()
        rule.waitUntil(10_000) { readPlayer { player -> player.currentTracks.groups.any { group ->
            group.type == C.TRACK_TYPE_TEXT && group.length > 0 && group.isTrackSelected(0) &&
                group.getTrackFormat(0).language == "fr"
        } } }
        rule.waitUntil(15_000) { brokenRequested.get() }
        val after404 = currentPosition()
        rule.waitUntil(10_000) { readPlayer {
            it.playbackState == Player.STATE_READY && it.isPlaying && it.currentPosition > after404 + 300
        } }
        assertTrue("video still plays after subtitle 404", readPlayer { it.playerError == null })

        openSubtitles()
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.waitUntil(10_000) { rule.onAllNodesWithText("Off").fetchSemanticsNodes().isEmpty() }
        rule.onAllNodesWithText("Player closed").fetchSemanticsNodes().also { assertTrue(it.isEmpty()) }
        rule.activityRule.scenario.onActivity { it.onBackPressedDispatcher.onBackPressed() }
        rule.onNodeWithText("Player closed").assertExists()
    }
    @Test fun sessionSubtitleUrlCanBeAddedAndRemovedWithoutRestartingVideo() {
        val extractor = PlayerLinkExtractor { _, _, _ -> extractionCount.incrementAndGet(); listOf(CinelabBridge.ExtractedLink(
            url = server.url("/video.mp4").toString(), name = "Test", referer = "", quality = 720,
            headers = emptyMap(), type = "mp4")) }
        rule.activityRule.scenario.onActivity { activity ->
            activity.setContent { CinelabTheme {
                DesktopPlayerScreen("test", "session-subtitles", "Test", linkExtractor = extractor, onBack = {})
            } }
        }
        awaitWithDiagnostics { readPlayer { it.playbackState == Player.STATE_READY && it.currentPosition > 500 } }
        openSubtitles()
        rule.onNodeWithText("Add URL").performClick()
        rule.onNodeWithText("SRT or VTT URL").performTextInput("not a URL")
        rule.onNodeWithText("Add", substring = false).performClick()
        assertTrue(rule.onAllNodesWithText("Enter a valid HTTP or HTTPS URL.").fetchSemanticsNodes().isNotEmpty())
        rule.onNodeWithText("SRT or VTT URL").performTextClearance()
        rule.onNodeWithText("SRT or VTT URL").performTextInput(server.url("/missing.vtt").toString())
        rule.onNodeWithText("Add", substring = false).performClick()
        rule.waitUntil(15_000) { rule.onAllNodesWithText("Could not load subtitle.", substring = true).fetchSemanticsNodes().isNotEmpty() }
        rule.onNodeWithText("SRT or VTT URL").performTextClearance()
        rule.onNodeWithText("SRT or VTT URL").performTextInput(server.url("/valid.vtt").toString())
        val before = currentPosition()
        rule.onNodeWithText("Add", substring = false).performClick()
        rule.waitUntil(15_000) { rule.onAllNodesWithText("Subtitles: File").fetchSemanticsNodes().isNotEmpty() }
        assertTrue("adding subtitles must not restart video", currentPosition() >= before - 500)
        rule.onNodeWithText("Remove").performScrollTo().performClick()
        rule.waitUntil(10_000) { rule.onAllNodesWithText("Subtitles: Off").fetchSemanticsNodes().isNotEmpty() }
        assertTrue(readPlayer { it.playerError == null })
    }

    @Test fun chunkedUnknownLengthDownloadClosesAndIsConfirmed() {
        val context = rule.activity.applicationContext
        val bytes = InstrumentationRegistry.getInstrumentation().context.assets
            .open("cinelab-fixture.mp4").use { it.readBytes() }
        val requestedRange = AtomicReference<String?>(null)
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return if (request.method == "HEAD") {
                    MockResponse().setResponseCode(200).addHeader("Accept-Ranges", "none")
                } else {
                    requestedRange.set(request.getHeader("Range"))
                    MockResponse().setResponseCode(200).addHeader("Content-Type", "video/mp4")
                        .setChunkedBody(Buffer().write(bytes), 1024)
                }
            }
        }
        val preferences = androidx.preference.PreferenceManager.getDefaultSharedPreferences(context)
        val pathKey = context.getString(com.lagradost.cloudstream3.R.string.download_path_key)
        val previous = preferences.getString(pathKey, null)
        val base = java.io.File(context.cacheDir, "download-eof-${System.nanoTime()}").apply { mkdirs() }
        val id = 738201
        preferences.edit().putString(pathKey, base.absolutePath).commit()
        val link = object : com.lagradost.cloudstream3.IDownloadableMinimum {
            override val url = server.url("/fixture.mp4").toString()
            override val referer = ""
            override val headers = emptyMap<String, String>()
        }
        val manager = com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager
        try {
            val result = kotlinx.coroutines.runBlocking {
                manager.downloadThing(context, link, "fixture", "Movies", "mp4", false, id, {}, 1)
            }
            assertEquals(com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.DownloadStatus.Success, result)
            val info = manager.getDownloadFileInfo(context, id)
            assertNotNull(info)
            assertEquals(bytes.size.toLong(), info!!.fileLength)
            assertEquals(bytes.size.toLong(), info.totalBytes)
            assertNotNull(com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.playableUri(context, id, info))
            assertEquals(null, requestedRange.get())
        } finally {
            com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.clear(context, id)
            with(com.lagradost.cloudstream3.utils.DataStore) { context.removeKey(manager.KEY_DOWNLOAD_INFO, id.toString()) }
            if (previous == null) preferences.edit().remove(pathKey).commit()
            else preferences.edit().putString(pathKey, previous).commit()
            base.deleteRecursively()
        }
    }

    @Suppress("DEPRECATION")
    @Test fun finiteHlsDownloadIsConfirmedForOfflinePlayback() {
        val context = rule.activity.applicationContext
        val segment = InstrumentationRegistry.getInstrumentation().context.assets
            .open("cinelab-fixture.ts").use { it.readBytes() }
        val playlist = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:40\n" +
            "#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:40.0,\nsegment.ts\n#EXT-X-ENDLIST\n"
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.path?.substringBefore('?')) {
                "/index.m3u8" -> MockResponse().setResponseCode(200).setBody(playlist)
                "/segment.ts" -> MockResponse().setResponseCode(200).setBody(Buffer().write(segment))
                else -> MockResponse().setResponseCode(404)
            }
        }
        val preferences = androidx.preference.PreferenceManager.getDefaultSharedPreferences(context)
        val pathKey = context.getString(com.lagradost.cloudstream3.R.string.download_path_key)
        val previous = preferences.getString(pathKey, null)
        val base = java.io.File(context.cacheDir, "download-hls-${System.nanoTime()}").apply { mkdirs() }
        val id = 738202
        preferences.edit().putString(pathKey, base.absolutePath).commit()
        val link = com.lagradost.cloudstream3.utils.ExtractorLink(
            source = "Fixture", name = "HLS", url = server.url("/index.m3u8").toString(),
            referer = "", quality = 720, headers = emptyMap(),
            type = com.lagradost.cloudstream3.utils.ExtractorLinkType.M3U8,
        )
        val manager = com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager
        try {
            val result = kotlinx.coroutines.runBlocking {
                manager.downloadHLS(context, link, "fixture", "Movies", id, null, {}, 1)
            }
            assertEquals(com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager.DownloadStatus.Success, result)
            val info = manager.getDownloadFileInfo(context, id)
            assertNotNull(info)
            assertEquals(segment.size.toLong(), info!!.fileLength)
            assertNotNull(com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.playableUri(context, id, info))
        } finally {
            com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.clear(context, id)
            with(com.lagradost.cloudstream3.utils.DataStore) { context.removeKey(manager.KEY_DOWNLOAD_INFO, id.toString()) }
            if (previous == null) preferences.edit().remove(pathKey).commit()
            else preferences.edit().putString(pathKey, previous).commit()
            base.deleteRecursively()
        }
    }

}
