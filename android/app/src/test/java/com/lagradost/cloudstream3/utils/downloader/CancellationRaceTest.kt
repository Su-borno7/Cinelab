package com.lagradost.cloudstream3.utils.downloader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class CancellationRaceTest {
    @Test fun `cancel waits for a pop in progress and selects the published active instance`() {
        val lock = Any()
        val popped = CountDownLatch(1)
        val allowPublish = CountDownLatch(1)
        val startedCancel = CountDownLatch(1)
        var queued = true
        var active: String? = null
        val pool = Executors.newFixedThreadPool(2)
        try {
            val transition = pool.submit {
                synchronized(lock) {
                    queued = false
                    popped.countDown()
                    check(allowPublish.await(5, TimeUnit.SECONDS))
                    active = "episode"
                }
            }
            assertTrue(popped.await(5, TimeUnit.SECONDS))
            val cancellation = pool.submit<CancellationTarget<String>> {
                startedCancel.countDown()
                selectCancellation(lock, { active }, { val existed = queued; queued = false; existed })
            }
            assertTrue(startedCancel.await(5, TimeUnit.SECONDS))
            allowPublish.countDown()
            transition.get(5, TimeUnit.SECONDS)
            assertEquals(CancellationTarget.Active("episode"), cancellation.get(5, TimeUnit.SECONDS))
            assertFalse(queued)
        } finally {
            allowPublish.countDown()
            pool.shutdownNow()
        }
    }

    @Test fun `cancel before pop removes the queued item synchronously`() {
        val lock = Any()
        var queued = true
        val result = selectCancellation<String>(lock, { null }, { val existed = queued; queued = false; existed })
        assertEquals(CancellationTarget.Queued, result)
        assertFalse(synchronized(lock) { queued })
    }
}
