package com.cinelab.ui.bridge

import com.lagradost.cloudstream3.HomePageResponse
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.MainPageRequest
import com.lagradost.cloudstream3.SearchResponseList
import com.lagradost.cloudstream3.StubApplication
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.newHomePageResponse
import com.lagradost.cloudstream3.newMovieSearchResponse
import com.lagradost.cloudstream3.newSearchResponseList
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class ProgressiveProvidersTest {
    @org.junit.Test fun knownInteractiveSearchHostsAreSkipped() {
        org.junit.Assert.assertTrue(isInteractiveSearchHost("https://nepu.io/"))
        org.junit.Assert.assertTrue(isInteractiveSearchHost("https://www.nepu.io/"))
        org.junit.Assert.assertFalse(isInteractiveSearchHost("https://nepu.io.example.org/"))
    }

    private val context get() = RuntimeEnvironment.getApplication()

    private fun provider(label: String, gate: CompletableDeferred<Unit>? = null, stopped: CompletableDeferred<Unit>? = null) =
        object : MainAPI() {
            override var name = label
            override val hasMainPage = true
            private suspend fun waitForGate() {
                try { gate?.await() } finally { stopped?.complete(Unit) }
            }
            override suspend fun getMainPage(page: Int, request: MainPageRequest): HomePageResponse {
                waitForGate()
                return newHomePageResponse(label, listOf(newMovieSearchResponse(label, "https://example.test/$label", TvType.Movie)))
            }
            override suspend fun search(query: String, page: Int): SearchResponseList {
                waitForGate()
                return newSearchResponseList(listOf(newMovieSearchResponse(label, "https://example.test/$label", TvType.Movie)))
            }
        }

    @Test fun `challenge host is skipped while healthy provider returns`() = runBlocking {
        val calls = java.util.concurrent.atomic.AtomicInteger()
        val challenge = object : MainAPI() {
            override var name = "challenge"
            override var mainUrl = "https://www.nepu.io"
            override suspend fun search(query: String, page: Int): SearchResponseList {
                calls.incrementAndGet()
                error("interactive challenge should not run")
            }
        }
        val result = CinelabBridge.searchAllProviders(context, "query", providerLoader = { listOf(challenge, provider("healthy")) })
        assertEquals(0, calls.get())
        assertEquals("healthy", (result as CinelabBridge.SearchResult.Complete).items.single().title)
    }

    @Test fun `concurrent progressive snapshots have unique groups and never shrink`() = runBlocking {
        val snapshots = java.util.Collections.synchronizedList(mutableListOf<CinelabBridge.SearchProgress>())
        val providers = (0 until 20).map { provider("provider$it") }
        CinelabBridge.searchAllProviders(context, "query", maxConcurrent = 8, providerLoader = { providers },
            onProgress = { snapshots.add(it) })
        val copy = synchronized(snapshots) { snapshots.toList() }
        assertEquals((0..20).toList(), copy.map { it.completed })
        copy.forEach { snapshot ->
            val groups = com.cinelab.ui.sources.rankSearchResults(com.cinelab.ui.sources.groupSearchResults(snapshot.items), "query")
            assertEquals(groups.size, groups.map { it.key.preferenceKey() }.toSet().size)
        }
    }

    @Test fun `home emits fast rows before slow provider and keeps both`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val updates = Channel<List<com.cinelab.ui.screens.home.HomeRow>>(Channel.UNLIMITED)
        val result = async {
            CinelabBridge.loadHomeContentOptimized(context, providerLoader = { listOf(provider("fast"), provider("slow", gate)) },
                installedExtensionCount = { 2 }, onPartial = { rows, _, _, _ -> updates.trySend(rows) })
        }
        val first = withTimeout(5_000) { updates.receive() }
        assertEquals("fast", first.single().providerName)
        assertFalse(result.isCompleted)
        gate.complete(Unit)
        val final = withTimeout(5_000) { result.await() } as CinelabBridge.HomeLoadResult.Success
        assertEquals(setOf("fast", "slow"), final.rows.map { it.providerName }.toSet())
    }

    @Test fun `search emits fast results and cancels slow provider`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val stopped = CompletableDeferred<Unit>()
        val started = CompletableDeferred<Unit>()
        val slow = object : MainAPI() {
            override var name = "slow"
            override suspend fun search(query: String, page: Int): SearchResponseList {
                started.complete(Unit)
                try { gate.await() } finally { stopped.complete(Unit) }
                return newSearchResponseList(emptyList())
            }
        }
        val updates = Channel<CinelabBridge.SearchProgress>(Channel.UNLIMITED)
        val job = launch {
            CinelabBridge.searchAllProviders(context, "query", providerLoader = { listOf(provider("fast"), slow) },
                onProgress = { updates.trySend(it) })
        }
        withTimeout(5_000) { started.await() }
        val first = withTimeout(5_000) {
            var update = updates.receive()
            while (update.items.isEmpty()) update = updates.receive()
            update
        }
        assertEquals("fast", first.items.single().providerName)
        assertEquals(1, first.completed)
        assertTrue(job.isActive)
        job.cancelAndJoin()
        withTimeout(5_000) { stopped.await() }
        assertTrue(job.isCancelled)
    }
}
