package com.lagradost.cloudstream3.ui.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The suggestion row used to be fed only by the TMDB search API, so without a
 * network or an API key it was always empty ("no suggestions while typing").
 * These tests pin the local-first merge behavior.
 */
class SearchSuggestionsTest {

    private fun historyOf(vararg pairs: Pair<String, Long>): List<SearchHistoryItem> =
        pairs.map { (text, at) ->
            SearchHistoryItem(searchedAt = at, searchText = text, type = emptyList(), key = text.hashCode().toString())
        }

    @Test
    fun localSuggestionsMatchCaseInsensitiveSubstring() {
        val history = historyOf("Black Clover" to 5L, "Solo Leveling" to 9L, "black dog" to 7L)
        val out = SuggestionMerge.localSuggestions(history, "BLACK")
        assertEquals(listOf("black dog", "Black Clover"), out) // most recent (black dog, 7) first
    }

    @Test
    fun localSuggestionsExcludeNothingExact() {
        // Typing a query that matches history exactly should suggest it — a
        // suggestion row that hides the obvious choice is useless
        val history = historyOf("solo leveling" to 3L)
        assertEquals(listOf("solo leveling"), SuggestionMerge.localSuggestions(history, "solo leveling"))
    }

    @Test
    fun localSuggestionsDeduplicateCaseInsensitively() {
        val history = historyOf("Black Clover" to 1L, "black clover" to 2L, "BLACK CLOVER" to 3L)
        assertEquals(listOf("BLACK CLOVER"), SuggestionMerge.localSuggestions(history, "black"))
    }

    @Test
    fun localSuggestionsRespectLimit() {
        val history = historyOf(*Array(10) { "query $it" to it.toLong() })
        assertEquals(5, SuggestionMerge.localSuggestions(history, "query").size)
    }

    @Test
    fun localSuggestionsIgnoreBlankAndShortQueries() {
        val history = historyOf("solo leveling" to 1L)
        assertTrue(SuggestionMerge.localSuggestions(history, "s").isEmpty())
        assertTrue(SuggestionMerge.localSuggestions(history, "   ").isEmpty())
        assertTrue(SuggestionMerge.localSuggestions(history, "").isEmpty())
    }

    @Test
    fun localSuggestionsWorksWithEmptyHistory() {
        assertTrue(SuggestionMerge.localSuggestions(emptyList(), "solo").isEmpty())
    }

    @Test
    fun mergePutsBanglishFirstThenLocalThenRemote() {
        val merged = SuggestionMerge.merge(
            banglish = "নাটক",
            local = listOf("natok", "Natok", "Natokk"),
            remote = listOf("Natok Bahini", "black clover"),
        )
        assertEquals(listOf("নাটক", "natok", "Natokk", "Natok Bahini", "black clover"), merged)
    }

    @Test
    fun mergeDeduplicatesAcrossSourcesCaseInsensitively() {
        val merged = SuggestionMerge.merge(
            banglish = null,
            local = listOf("Black Clover"),
            remote = listOf("black clover", "Solo Leveling"),
        )
        assertEquals(listOf("Black Clover", "Solo Leveling"), merged)
    }

    @Test
    fun mergeSkipsBlankEntriesAndCaps() {
        val merged = SuggestionMerge.merge(
            banglish = "  ",
            local = listOf("  "),
            remote = (1..20).map { "title $it" },
            cap = 10,
        )
        assertEquals(10, merged.size)
        assertEquals("title 1", merged.first())
    }

    @Test
    fun mergeWithAllSourcesMissingReturnsEmpty() {
        assertTrue(SuggestionMerge.merge(null, emptyList(), emptyList()).isEmpty())
    }
}
