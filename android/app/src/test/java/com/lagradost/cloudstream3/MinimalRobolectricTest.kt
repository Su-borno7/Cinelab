package com.lagradost.cloudstream3

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * Minimal Robolectric probe: if this fails, the sandbox itself is broken in this
 * configuration (not anything the layout tests do). Kept intentionally tiny so its
 * failure message is a single, complete annotation.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class MinimalRobolectricTest {
    @Test
    fun `sandbox context resolves`() {
        assertNotNull(RuntimeEnvironment.getApplication())
        assertTrue(RuntimeEnvironment.getApplication().packageName.isNotEmpty())
    }
}
