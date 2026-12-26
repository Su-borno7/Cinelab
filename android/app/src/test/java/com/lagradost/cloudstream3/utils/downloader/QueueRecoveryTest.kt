package com.lagradost.cloudstream3.utils.downloader

import kotlinx.coroutines.async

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
    @Test fun `concurrent duplicate enqueue accepts exactly one`() = kotlinx.coroutines.runBlocking {
        val queue = kotlinx.coroutines.flow.MutableStateFlow(emptyArray<Int>())
        val accepted = kotlinx.coroutines.coroutineScope {
            (0 until 100).map {
                async(kotlinx.coroutines.Dispatchers.Default) { enqueueIfAbsent(queue, 17) { value -> value } }
            }.map { it.await() }.count { it }
        }
        assertEquals(1, accepted)
        assertEquals(listOf(17), queue.value.toList())
        assertEquals(false, enqueueIfAbsent(queue, 17) { it })
    }

    @Test fun `removing absent id does not change queue or signal cancellation`() {
        val queue = kotlinx.coroutines.flow.MutableStateFlow(arrayOf(1, 2))
        assertEquals(false, removeQueued(queue, 3, { it }, { it.toTypedArray() }))
        assertEquals(listOf(1, 2), queue.value.toList())
        assertEquals(true, removeQueued(queue, 2, { it }, { it.toTypedArray() }))
        assertEquals(listOf(1), queue.value.toList())
        assertEquals(false, removeQueued(queue, 2, { it }, { it.toTypedArray() }))
    }

}
