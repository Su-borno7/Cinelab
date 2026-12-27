package com.cinelab.ui.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PlayerWindowLeaseTest {
    @Test fun overlappingPlayersRestoreOriginalOnlyAfterLastExit() {
        val lease = PlayerWindowLease<String>()
        assertEquals("portrait", lease.acquire { "portrait" })
        assertEquals("portrait", lease.acquire { "landscape" })
        assertNull(lease.release())
        assertEquals("portrait", lease.release())
        assertEquals("new baseline", lease.acquire { "new baseline" })
        assertEquals("new baseline", lease.release())
    }

    @Test fun lateCaptureSurvivesHandoff() {
        val lease = PlayerWindowLease<String>()
        lease.acquire { "pending" }
        lease.update("captured")
        assertEquals("captured", lease.acquire { "wrong" })
        assertNull(lease.release())
        assertEquals("captured", lease.release())
    }
}
