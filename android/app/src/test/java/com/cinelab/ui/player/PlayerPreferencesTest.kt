package com.cinelab.ui.player

import androidx.preference.PreferenceManager
import org.junit.After
import org.junit.Assert.assertEquals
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
}
