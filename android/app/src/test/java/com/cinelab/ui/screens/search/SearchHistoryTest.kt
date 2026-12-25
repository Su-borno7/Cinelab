package com.cinelab.ui.screens.search

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class SearchHistoryTest {
    @Test fun persistenceDeduplicationDeletionAndLimit() {
        val context = RuntimeEnvironment.getApplication()
        val history = SearchHistory(context)
        history.clear()
        history.add("  Movie  ")
        history.add("Series")
        history.add("movie")
        assertEquals(listOf("movie", "Series"), SearchHistory(context).entries())
        assertEquals(listOf("Series"), history.remove("movie"))
        repeat(25) { history.add("query$it") }
        assertEquals(20, SearchHistory(context).entries().size)
        history.clear()
        assertEquals(emptyList<String>(), SearchHistory(context).entries())
    }
}
