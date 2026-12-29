package com.lagradost.cloudstream3.plugins

import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.R
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class PluginUpdatePolicyTest {
    @Test fun `setting and activity share default preferences and resource key`() {
        val context = RuntimeEnvironment.getApplication()
        val prefs = PreferenceManager.getDefaultSharedPreferences(context)
        prefs.edit().clear().commit()
        assertTrue(PluginUpdatePreferences.isEnabled(context))
        PluginUpdatePreferences.setEnabled(context, false)
        assertFalse(prefs.getBoolean(context.getString(R.string.auto_update_plugins_key), true))
        prefs.edit().putBoolean(context.getString(R.string.auto_update_plugins_key), true).commit()
        assertTrue(PluginUpdatePreferences.isEnabled(context))
    }

    @Test fun `failed attempt stays due and successful attempt advances timestamp`() {
        val context = RuntimeEnvironment.getApplication()
        PreferenceManager.getDefaultSharedPreferences(context).edit().clear().commit()
        val now = 10_000_000L
        assertTrue(PluginUpdatePreferences.isDue(context, now))
        runBlocking { assertNull(updateAttempt<Int>({ error("network") }) {}) }
        assertTrue(PluginUpdatePreferences.isDue(context, now))
        PluginUpdatePreferences.markSuccessful(context, now)
        assertFalse(PluginUpdatePreferences.isDue(context, now + 1_000))
        assertTrue(PluginUpdatePreferences.isDue(context, now + 3_600_001))
    }

    @Test fun `failure isolated while cancellation propagates`() = runBlocking {
        val results = listOf(1, 2, 3).map { n -> updateAttempt({ if (n == 2) error("failed") else n }) {} }
        assertEquals(listOf(1, null, 3), results)
        try { updateAttempt<Int>({ throw CancellationException("cancel") }) {}; fail("cancellation swallowed") }
        catch (_: CancellationException) { }
    }
}
