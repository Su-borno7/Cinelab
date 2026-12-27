package com.cinelab.ui.screens.home

import com.cinelab.ui.bridge.CinelabBridge
import com.lagradost.cloudstream3.StubApplication
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class HomeViewModelTest {
    private val dispatcher = StandardTestDispatcher()

    @Before fun setUp() { Dispatchers.setMain(dispatcher) }
    @After fun tearDown() { Dispatchers.resetMain() }

    @Test fun `invalidateCache causes next load to call loader again`() = runTest(dispatcher) {
        var calls = 0
        val vm = HomeViewModel(HomeContentLoader { _, _ ->
            calls++
            CinelabBridge.HomeLoadResult.Success(emptyList(), emptyList(), 0)
        }, dispatcher)
        val context = RuntimeEnvironment.getApplication()
        vm.loadHomeContent(context)
        advanceUntilIdle()
        assertEquals(1, calls)
        assertTrue(vm.homeState.value is HomeState.Success)
        vm.loadHomeContent(context)
        advanceUntilIdle()
        assertEquals(1, calls)
        vm.invalidateCache()
        vm.loadHomeContent(context)
        advanceUntilIdle()
        assertEquals(2, calls)
    }

    @Test fun `partial result retains returned rows and reports error`() = runTest(dispatcher) {
        val row = HomeRow("Available", "Test provider", emptyList())
        val vm = HomeViewModel(HomeContentLoader { _, _ ->
            CinelabBridge.HomeLoadResult.Partial(listOf(row), emptyList(), 1, 2, "one failed")
        }, dispatcher)
        vm.loadHomeContent(RuntimeEnvironment.getApplication())
        advanceUntilIdle()
        val result = vm.homeState.value as HomeState.Success
        assertEquals(listOf(row), result.rows)
        assertTrue(result.error.orEmpty().contains("one failed"))
    }
    @Test fun `progressive home shows fast rows and invalidation cancels pending load`() = runTest(dispatcher) {
        val gate = CompletableDeferred<Unit>()
        var cancelled = false
        val row = HomeRow("Fast", "provider", emptyList())
        val loader = object : HomeContentLoader {
            override suspend fun load(context: android.content.Context, onProgress: ((Int, Int) -> Unit)?) =
                CinelabBridge.HomeLoadResult.Success(listOf(row), emptyList(), 1)
            override suspend fun loadProgressively(context: android.content.Context, onPartial: (List<HomeRow>, List<HeroItem>) -> Unit): CinelabBridge.HomeLoadResult {
                onPartial(listOf(row), emptyList())
                try { gate.await() } finally { cancelled = !gate.isCompleted }
                return CinelabBridge.HomeLoadResult.Success(listOf(row), emptyList(), 1)
            }
        }
        val vm = HomeViewModel(loader, dispatcher)
        vm.loadHomeContent(RuntimeEnvironment.getApplication())
        runCurrent()
        val partial = vm.homeState.value as HomeState.Success
        assertEquals(listOf(row), partial.rows)
        assertTrue(partial.isRefreshing)
        vm.invalidateCache()
        runCurrent()
        assertTrue(cancelled)
    }

    @Test fun `provider changes invalidate cached home when returning`() = runTest(dispatcher) {
        var calls = 0
        val vm = HomeViewModel(HomeContentLoader { _, _ ->
            calls++
            CinelabBridge.HomeLoadResult.Success(emptyList(), emptyList(), 0)
        }, dispatcher)
        val context = RuntimeEnvironment.getApplication()
        val first = object : com.lagradost.cloudstream3.MainAPI() {}
        val second = object : com.lagradost.cloudstream3.MainAPI() {}
        vm.loadForProviders(context, listOf(first))
        advanceUntilIdle()
        vm.loadForProviders(context, listOf(first))
        advanceUntilIdle()
        assertEquals(1, calls)
        vm.loadForProviders(context, listOf(second))
        advanceUntilIdle()
        assertEquals(2, calls)
    }

    @Test fun `failure uses cached rows until invalidated then reports error`() = runTest(dispatcher) {
        val row = HomeRow("Cached", "provider", emptyList())
        var calls = 0
        val vm = HomeViewModel(HomeContentLoader { _, _ ->
            if (++calls == 1) CinelabBridge.HomeLoadResult.Success(listOf(row), emptyList(), 1)
            else CinelabBridge.HomeLoadResult.Failure("offline")
        }, dispatcher)
        val context = RuntimeEnvironment.getApplication()
        vm.loadHomeContent(context)
        advanceUntilIdle()
        vm.loadHomeContent(context, forceRefresh = true)
        advanceUntilIdle()
        val fallback = vm.homeState.value as HomeState.Success
        assertEquals(listOf(row), fallback.rows)
        assertTrue(fallback.error.orEmpty().contains("offline"))
        vm.invalidateCache()
        vm.loadHomeContent(context)
        advanceUntilIdle()
        assertTrue(vm.homeState.value is HomeState.Error)
    }

}
