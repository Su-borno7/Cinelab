package com.cinelab.ui.player

import androidx.preference.PreferenceManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import androidx.media3.common.Player
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = com.lagradost.cloudstream3.StubApplication::class)
class PlayerPreferencesTest {
    private val context get() = RuntimeEnvironment.getApplication()
    @Before fun setup() { PreferenceManager.getDefaultSharedPreferences(context).edit().clear().commit() }
    @After fun cleanup() { PreferenceManager.getDefaultSharedPreferences(context).edit().clear().commit() }

    @Test fun `appearance defaults and changes persist across instances`() {
        val first = PlayerPreferences(context)
        assertEquals(SubtitleSize.MEDIUM, first.subtitleSize)
        assertEquals(SubtitleColor.WHITE, first.subtitleColor)
        first.subtitleSize = SubtitleSize.LARGE
        first.subtitleColor = SubtitleColor.YELLOW
        assertEquals(SubtitleSize.LARGE, PlayerPreferences(context).subtitleSize)
        assertEquals(SubtitleColor.YELLOW, PlayerPreferences(context).subtitleColor)
    }

    @Test fun `invalid values fall back safely`() {
        PreferenceManager.getDefaultSharedPreferences(context).edit()
            .putString("cinelab_subtitle_size", "bad").putString("cinelab_subtitle_color", "bad").commit()
        assertEquals(SubtitleSize.MEDIUM, PlayerPreferences(context).subtitleSize)
        assertEquals(SubtitleColor.WHITE, PlayerPreferences(context).subtitleColor)
    }
    @Test fun `skip settings and target are bounded`() {
        val settings = PlayerPreferences(context)
        assertEquals(85, settings.skipIntroSeconds)
        settings.skipIntroSeconds = 120
        assertEquals(120, PlayerPreferences(context).skipIntroSeconds)
        settings.skipIntroSeconds = 999
        assertEquals(300, settings.skipIntroSeconds)
        assertEquals(95_000L, skipIntroTarget(10_000L, 100_000L, 85))
        assertEquals(100_000L, skipIntroTarget(30_000L, 100_000L, 85))
        assertEquals(95_000L, skipIntroTarget(10_000L, -1L, 85))
    }

    @Test fun `skip intro is hidden at end and outside intro window`() {
        assertTrue(shouldShowSkipIntro(Player.STATE_READY, 99_999, 300_000, 85))
        assertFalse(shouldShowSkipIntro(Player.STATE_READY, 100_000, 300_000, 85))
        assertFalse(shouldShowSkipIntro(Player.STATE_READY, 98_000, 100_000, 85))
        assertFalse(shouldShowSkipIntro(Player.STATE_ENDED, 0, -1, 85))
        assertTrue(shouldShowSkipIntro(Player.STATE_READY, 0, -1, 85))
        assertFalse(shouldShowSkipIntro(Player.STATE_READY, 0, 1_500, 85))
    }

    @Test fun `auto next preference defaults on and persists`() {
        val settings = PlayerPreferences(context)
        assertTrue(settings.autoNextEpisode)
        settings.autoNextEpisode = false
        assertFalse(PlayerPreferences(context).autoNextEpisode)
        PlayerPreferences(context).autoNextEpisode = true
        assertTrue(settings.autoNextEpisode)
    }

    @Test fun `auto next requires ended episode and is suppressed by cancellation or panel`() {
        fun allowed(ended: Boolean = true, episode: Boolean = true, enabled: Boolean = true,
                    next: Boolean = true, panel: Boolean = false, cancelled: Boolean = false,
                    dispatched: Boolean = false) = shouldStartAutoNext(ended, episode, enabled, next, panel, cancelled, dispatched)
        assertTrue(allowed())
        assertFalse(allowed(ended = false)); assertFalse(allowed(episode = false))
        assertFalse(allowed(enabled = false)); assertFalse(allowed(next = false))
        assertFalse(allowed(panel = true)); assertFalse(allowed(cancelled = true)); assertFalse(allowed(dispatched = true))
        assertEquals(4, nextCountdownSecond(5)); assertEquals(0, nextCountdownSecond(1)); assertEquals(0, nextCountdownSecond(0))
    }

}
