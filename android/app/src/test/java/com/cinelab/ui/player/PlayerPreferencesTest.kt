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
    @Test fun `manual forward seek is bounded`() {
        assertEquals(20_000L, seekForwardTarget(10_000L, 100_000L, 10))
        assertEquals(100_000L, seekForwardTarget(95_000L, 100_000L, 10))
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

    @Test fun `pre roll triggers only on fresh eligible sessions`() {
        fun allowed(enabled: Boolean = true, position: Long = 0, auto: Boolean = false,
                    fallback: Boolean = false, shown: Boolean = false) =
            shouldPlayPreRollIntro(enabled, position, auto, fallback, shown)
        assertTrue(allowed()) // fresh movie or episode
        assertFalse(allowed(enabled = false))
        assertFalse(allowed(position = 1))
        assertFalse(allowed(auto = true))
        assertFalse(allowed(fallback = true))
        assertFalse(allowed(shown = true))
    }
    @Test fun `intro setting defaults on and persists`() {
        val prefs = PlayerPreferences(context)
        assertTrue(prefs.playPreRollIntro)
        prefs.playPreRollIntro = false
        assertFalse(PlayerPreferences(context).playPreRollIntro)
    }

}
