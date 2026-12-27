package com.cinelab.ui.player

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PlayerPipTest {
    @Test fun `pip requires supported version feature and active player`() {
        assertFalse(canEnterPlayerPip(25, true, true))
        assertFalse(canEnterPlayerPip(26, false, true))
        assertFalse(canEnterPlayerPip(26, true, false))
        assertTrue(canEnterPlayerPip(26, true, true))
        assertTrue(canEnterPlayerPip(31, true, true))
    }
}
