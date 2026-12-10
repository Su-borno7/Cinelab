package com.lagradost.cloudstream3.ui.search

import android.os.Looper
import androidx.lifecycle.Observer
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.StubApplication
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.SearchResponseList
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.newMovieSearchResponse
import com.lagradost.cloudstream3.newSearchResponseList
import com.lagradost.cloudstream3.utils.Coroutines.atomicListOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.withContext
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * Verifies the single-flight contract of `searchFinished`: it fires exactly once
 * per search, and only after every provider call has settled — never while the
 * providers are still streaming. The empty state on the search screen depends on
 * this to avoid flashing "Nothing found" for slow providers.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class SearchViewModelTest {

    private class FakeApi(
        override var name: String,
        private val gate: suspend () -> Unit = {},
    ) : MainAPI() {
        override suspend fun search(query: String, page: Int): SearchResponseList? {
            gate()
            val item = newMovieSearchResponse(
                "$name Test Movie",
                "https://example.com/$name/1",
                TvType.Movie,
            ) {
                year = 2020
            }
            return newSearchResponseList(listOf(item))
        }
    }

    // APIHolder.apis is reassigned wholesale by plugin loading; snapshot and restore it
    private val savedApis = APIHolder.apis

    @Before
    fun setUp() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        APIHolder.apis = atomicListOf()
    }

    @After
    fun tearDown() {
        APIHolder.apis = savedApis
        Dispatchers.resetMain()
    }

    private fun pumpMainLooper() {
        Shadows.shadowOf(Looper.getMainLooper()).idle()
    }

    private fun awaitCondition(timeoutMs: Long, cond: () -> Boolean): Boolean {
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end) {
            pumpMainLooper()
            if (cond()) return true
            Thread.sleep(25)
        }
        return cond()
    }

    @Test
    fun `searchFinished fires exactly once and not before providers settle`() {
        val slowGate = CountDownLatch(1)
        val fast = FakeApi("FastApi")
        val slow = FakeApi("SlowApi") {
            withContext(Dispatchers.IO) {
                // park the slow provider until the test releases it
                slowGate.await(10, TimeUnit.SECONDS)
            }
        }
        APIHolder.apis = atomicListOf(fast, slow)

        val viewModel = SearchViewModel()
        val finishedEvents = AtomicInteger(0)
        val observer = Observer<Int> { finishedEvents.incrementAndGet() }
        viewModel.searchFinished.observeForever(observer)
        // LiveData delivers the current value synchronously on observeForever;
        // measure deltas from that baseline
        val baseline = finishedEvents.get()

        viewModel.searchAndCancel(
            "search finished test query",
            providersActive = setOf("FastApi", "SlowApi"),
        )

        // Fast provider settles while the slow one is still streaming
        val fastSettled = awaitCondition(5_000) {
            viewModel.currentSearch.value?.containsKey("FastApi") == true
        }
        assertTrue("fast provider never settled", fastSettled)
        pumpMainLooper()
        assertEquals(
            "searchFinished must not fire while providers are still streaming",
            baseline,
            finishedEvents.get(),
        )

        slowGate.countDown()
        val posted = awaitCondition(10_000) { finishedEvents.get() > baseline }
        assertTrue("searchFinished never posted after providers settled", posted)

        // exactly one increment per search
        Thread.sleep(500)
        pumpMainLooper()
        assertEquals(baseline + 1, finishedEvents.get())

        viewModel.searchFinished.removeObserver(observer)
    }

    @Test
    fun `clearSearch posts searchFinished`() {
        APIHolder.apis = atomicListOf()
        val viewModel = SearchViewModel()
        val finishedEvents = AtomicInteger(0)
        val observer = Observer<Int> { finishedEvents.incrementAndGet() }
        viewModel.searchFinished.observeForever(observer)
        val baseline = finishedEvents.get()

        viewModel.clearSearch()
        pumpMainLooper()
        assertEquals(baseline + 1, finishedEvents.get())

        viewModel.searchFinished.removeObserver(observer)
    }
}
