package com.cinelab.ui.screens.home

import com.cinelab.ui.bridge.CinelabBridge
import com.lagradost.cloudstream3.StubApplication
import kotlinx.coroutines.Dispatchers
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
}
