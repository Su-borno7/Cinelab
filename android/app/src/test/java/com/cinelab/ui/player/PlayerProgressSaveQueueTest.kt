package com.cinelab.ui.player

import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class PlayerProgressSaveQueueTest {
    @Test fun `queued saves run asynchronously in order and survive a failing write`() = runTest {
        val writes = mutableListOf<Int>()
        val queue = PlayerProgressSaveQueue<Int>(StandardTestDispatcher(testScheduler)) { value ->
            if (value == 2) error("temporary failure")
            writes += value
        }
        queue.submit(1)
        queue.submit(2)
        queue.submit(3)
        assertTrue(writes.isEmpty())
        advanceUntilIdle()
        assertEquals(listOf(1, 3), writes)
    }
}
