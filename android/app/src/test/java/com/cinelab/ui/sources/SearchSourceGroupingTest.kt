package com.cinelab.ui.sources

import com.cinelab.ui.components.PosterItem
import org.junit.Assert.assertEquals
import org.junit.Test

class SearchSourceGroupingTest {
    private fun item(title: String, provider: String, year: String? = null, type: String? = "Movie") =
        PosterItem(id = provider + title, title = title, posterUrl = null, typeLabel = type,
            providerName = provider, providerUrl = "https://example.test/$provider", year = year)

    @Test fun `case unicode punctuation and whitespace normalize while distinct years and types stay separate`() {
        assertEquals("dune part two", normalizeSearchTitle(" DUNE: Part—Two!! "))
        val grouped = groupSearchResults(listOf(item("Dune: Part Two", "A", "2024"),
            item("dune part two", "B", "2024"), item("Dune: Part Two", "A", "2024"),
            item("Dune: Part Two", "C", "2021"), item("Dune: Part Two", "D", null),
            item("Dune: Part Two", "E", "2024", "Series")))
        assertEquals(listOf(2, 1, 1, 1), grouped.map { it.sources.size })
        assertEquals(2, grouped.first().sourceCount)
    }

    @Test fun `progressive additions preserve first group and provider order`() {
        val initial = groupSearchResults(listOf(item("Title", "A"), item("Other", "B")))
        val next = groupSearchResults(listOf(item("Title", "A"), item("Other", "B"), item("TITLE", "C")))
        assertEquals(initial.map { it.key }, next.map { it.key })
        assertEquals(listOf("A", "C"), next.first().sources.map { it.providerName })
    }
}
