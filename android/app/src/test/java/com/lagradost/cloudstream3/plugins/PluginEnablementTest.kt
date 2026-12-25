package com.lagradost.cloudstream3.plugins

import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class PluginEnablementTest {
    @Test fun defaultsToEnabledAndPersistsAcrossInstances() {
        val context = RuntimeEnvironment.getApplication()
        val store = PluginEnablement(context)
        store.forget("/a")
        assertTrue(store.isEnabled("/a"))
        assertTrue(store.setEnabled("/a", false))
        assertFalse(PluginEnablement(context).isEnabled("/a"))
        assertTrue(PluginEnablement(context).isEnabled("/b"))
        assertTrue(store.setEnabled("/a", true))
        assertTrue(PluginEnablement(context).isEnabled("/a"))
    }
}
