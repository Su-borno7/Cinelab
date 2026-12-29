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
    @Test fun `exact and all query words rank before partial`() {
        val groups = groupSearchResults(listOf(item("Solo Boy", "A"), item("Solo Leveling Season 2", "B"), item("Solo Leveling", "C")))
        assertEquals(listOf("Solo Leveling", "Solo Leveling Season 2", "Solo Boy"),
            rankSearchResults(groups, "solo leveling").map { it.poster.title })
    }

    @Test fun `matching posters join incomplete but not conflicting metadata`() {
        val a = item("Title", "A", "2024").copy(posterUrl = "https://example.test/poster.jpg")
        val b = item("Title", "B", null).copy(posterUrl = a.posterUrl)
        val c = item("Title", "C", "2021").copy(posterUrl = a.posterUrl)
        assertEquals(listOf(2, 1), groupSearchResults(listOf(a, b, c)).map { it.sourceCount })
    }
    @Test fun `keys remain unique for blank and repeated results across progressive snapshots`() {
        val data = listOf(item("", "A"), item("", "A"), item("", "B"), item("Title", "A"),
            item("title", "B"), item("TITLE", "C", "2023"))
        for (size in 0..data.size) {
            val groups = rankSearchResults(groupSearchResults(data.take(size)), "title")
            assertEquals(groups.size, groups.map { it.key.preferenceKey() }.toSet().size)
            groups.forEach { assertEquals(true, it.sources.isNotEmpty()) }
        }
    }
    @Test fun `large independent poster groups are indexed and unique`() {
        val items = (0 until 3000).map { index ->
            item("Title $index", "P$index").copy(posterUrl = "https://example.test/$index.jpg")
        }
        var checkpoints = 0
        val groups = groupSearchResults(items) { checkpoints++ }
        assertEquals(items.size, groups.size)
        assertEquals(groups.size, groups.map { it.key.preferenceKey() }.toSet().size)
        assertEquals(items.size, checkpoints)
    }

    @Test fun `cancellation interrupts obsolete grouping`() {
        val items = (0 until 100).map { item("Title $it", "P$it") }
        var calls = 0
        try {
            groupSearchResults(items) { if (++calls == 5) throw kotlinx.coroutines.CancellationException() }
            org.junit.Assert.fail("expected cancellation")
        } catch (_: kotlinx.coroutines.CancellationException) { }
        assertEquals(5, calls)
    }
}
