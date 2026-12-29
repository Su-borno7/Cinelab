package com.cinelab.ui.screens.search

import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.PosterItem
import com.lagradost.cloudstream3.StubApplication
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.*
import org.junit.*
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28], application = StubApplication::class)
class SearchExplicitHistoryTest {
    private val dispatcher = StandardTestDispatcher()
    @Before fun setup() { Dispatchers.setMain(dispatcher) }
    @After fun teardown() { Dispatchers.resetMain() }
    @Test fun typingSearchesButOnlyExplicitActionsSaveHistory() = runTest(dispatcher) {
        val context = RuntimeEnvironment.getApplication()
        val history = SearchHistory(context)
        history.clear()
        val vm = SearchViewModel(SearchLoader { _, query ->
            flowOf(CinelabBridge.SearchEvent.Finished(CinelabBridge.SearchResult.Complete(
                listOf(PosterItem(query, query, null)))))
        })
        vm.setQuery(context, "Mov")
        advanceTimeBy(401); runCurrent()
        Assert.assertEquals("Mov", vm.searchResults.single().title)
        Assert.assertTrue(history.entries().isEmpty())
        vm.setQuery(context, " Movie ")
        advanceTimeBy(401); runCurrent()
        Assert.assertEquals(" Movie ", vm.searchResults.single().title)
        Assert.assertEquals(listOf("Movie"), vm.saveQuery(history)) // submit
        Assert.assertEquals(listOf("Movie"), vm.saveQuery(history)) // select result, no duplicate
        history.clear()
    }
}
