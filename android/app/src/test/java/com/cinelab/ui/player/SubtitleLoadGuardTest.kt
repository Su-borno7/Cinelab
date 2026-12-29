package com.cinelab.ui.player

import org.junit.Assert.*
import org.junit.Test

class SubtitleLoadGuardTest {
    @Test fun onlyActiveTerminalFailuresClearSelection() {
        val started = 1L to "ext_subtitle_0"
        assertTrue(isActiveSubtitleFailure(started, 1L, "ext_subtitle_0", true))
        assertFalse(isActiveSubtitleFailure(started, 1L, "ext_subtitle_0", false))
        assertFalse(isActiveSubtitleFailure(started, 2L, "ext_subtitle_1", true))
        assertFalse(isActiveSubtitleFailure(started, 2L, "ext_subtitle_0", true))
        assertFalse(isActiveSubtitleFailure(started, 2L, null, true))
        assertFalse(isActiveSubtitleFailure(null, 1L, "ext_subtitle_0", true))
    }
}
