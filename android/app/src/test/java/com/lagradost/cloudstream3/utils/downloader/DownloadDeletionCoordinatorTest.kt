package com.lagradost.cloudstream3.utils.downloader

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadDeletionCoordinatorTest {
    @Test fun `deletion waits until worker shutdown is complete`() = runBlocking {
        val entered = CompletableDeferred<Unit>()
        val stopped = CompletableDeferred<Unit>()
        var deleted = false
        val operation = async {
            if (awaitDownloadQuiescence(5_000) { entered.complete(Unit); stopped.await() }) deleted = true
        }
        entered.await()
        assertFalse(deleted)
        stopped.complete(Unit)
        operation.await()
        assertTrue(deleted)
    }

    @Test fun `timeout never authorizes deletion`() = runBlocking {
        val neverStops = CompletableDeferred<Unit>()
        var deleted = false
        if (awaitDownloadQuiescence(20) { neverStops.await() }) deleted = true
        assertFalse(deleted)
    }
}
