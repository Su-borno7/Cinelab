package com.cinelab.ui.screens.downloads

import org.junit.Assert.assertEquals
import org.junit.Test

class DownloadProgressTest {
    @Test fun `known progress is bounded and unknown totals are indeterminate`() {
        assertEquals(0f, downloadProgressFraction(0, 100), 0f)
        assertEquals(0.25f, downloadProgressFraction(25, 100), 0f)
        assertEquals(1f, downloadProgressFraction(120, 100), 0f)
        assertEquals(-1f, downloadProgressFraction(10, 0), 0f)
        assertEquals(-1f, downloadProgressFraction(-1, 100), 0f)
    }
}
