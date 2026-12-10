package com.lagradost.cloudstream3

import android.view.LayoutInflater
import android.view.View
import androidx.appcompat.view.ContextThemeWrapper
import org.junit.Assert.assertNotNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Inflates the key screens so a missing `layout_*` attribute (the class of bug that
 * crashed Search at startup) fails the unit-test step instead of crashing users.
 * The app theme is applied so `?attr/…` references resolve.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class LayoutInflateTest {

    private fun inflate(layoutRes: Int): View {
        val context = ContextThemeWrapper(
            RuntimeEnvironment.getApplication(),
            R.style.AppTheme,
        )
        return LayoutInflater.from(context).inflate(layoutRes, null)
    }

    @Test
    fun `fragment_search inflates`() {
        assertNotNull(inflate(R.layout.fragment_search))
    }

    @Test
    fun `fragment_home inflates`() {
        assertNotNull(inflate(R.layout.fragment_home))
    }

    @Test
    fun `home_hero_banner inflates`() {
        assertNotNull(inflate(R.layout.home_hero_banner))
    }

    @Test
    fun `fragment_result inflates`() {
        assertNotNull(inflate(R.layout.fragment_result))
    }
}
