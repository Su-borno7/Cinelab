package com.cinelab.ui.screens.home

import com.cinelab.ui.bridge.CinelabBridge
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.MainPageRequest
import com.lagradost.cloudstream3.HomePageResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.newHomePageResponse
import com.lagradost.cloudstream3.newMovieSearchResponse
import com.lagradost.cloudstream3.StubApplication
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class HomeLoaderTest {
    private val context get() = RuntimeEnvironment.getApplication()

    @Test fun `no installed extensions has explicit empty reason`() = runBlocking {
        val result = CinelabBridge.loadHomeContentOptimized(
            context, providerLoader = { emptyList() }, installedExtensionCount = { 0 }
        )
        assertEquals(CinelabBridge.HomeLoadResult.Empty(
            CinelabBridge.HomeLoadResult.EmptyReason.NoExtensions), result)
    }

    @Test fun `registered providers without home have different empty reason`() = runBlocking {
        val result = CinelabBridge.loadHomeContentOptimized(
            context, providerLoader = { listOf(object : MainAPI() {}) }, installedExtensionCount = { 1 }
        )
        assertEquals(CinelabBridge.HomeLoadResult.Empty(
            CinelabBridge.HomeLoadResult.EmptyReason.NoHomeProviders), result)
    }

    @Test fun `installed extension without registered providers reports failure`() = runBlocking {
        val result = CinelabBridge.loadHomeContentOptimized(
            context, providerLoader = { emptyList() }, installedExtensionCount = { 1 }
        )
        assertTrue(result is CinelabBridge.HomeLoadResult.Failure)
    }

    @Test fun `one failing provider does not discard another provider row`() = runBlocking {
        val good = object : MainAPI() {
            override var name = "Good"
            override val hasMainPage = true
            override suspend fun getMainPage(page: Int, request: MainPageRequest): HomePageResponse =
                newHomePageResponse("Results", listOf(newMovieSearchResponse(
                    "Test", "https://example.test/movie", TvType.Movie
                )))
        }
        val bad = object : MainAPI() {
            override var name = "Bad"
            override val hasMainPage = true
            override suspend fun getMainPage(page: Int, request: MainPageRequest): HomePageResponse {
                throw IllegalStateException("test failure")
            }
        }
        val result = CinelabBridge.loadHomeContentOptimized(
            context, providerLoader = { listOf(good, bad) }, installedExtensionCount = { 2 }
        )
        assertTrue("Expected partial result; got $result", result is CinelabBridge.HomeLoadResult.Partial)
        result as CinelabBridge.HomeLoadResult.Partial
        assertEquals("Results", result.rows.single().title)
        assertEquals(1, result.completedProviders)
    }

}
