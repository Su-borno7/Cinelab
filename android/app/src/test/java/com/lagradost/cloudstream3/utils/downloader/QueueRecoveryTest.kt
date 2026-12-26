package com.lagradost.cloudstream3.utils.downloader

import org.junit.Assert.assertEquals
import org.junit.Test

class QueueRecoveryTest {
    @Test fun `recovery keeps order deduplicates and excludes active ids`() {
        val result = mergeRecoveredQueue(listOf(1, 2, 3), listOf(3, 4, 2, 5), setOf(2, 4)) { it }
        assertEquals(listOf(1, 3, 5), result)
    }

    @Test fun `empty recovery preserves queued work`() {
        assertEquals(listOf(7, 8), mergeRecoveredQueue(emptyList(), listOf(7, 8), emptySet()) { it })
    }
}
