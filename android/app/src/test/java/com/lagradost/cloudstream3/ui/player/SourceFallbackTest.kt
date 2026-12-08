package com.lagradost.cloudstream3.ui.player

import com.lagradost.cloudstream3.ui.search.SearchSource
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/**
 * Tests for the automatic source-fallback selection, including the A→B→A
 * ping-pong loop: once both sources have been tried, [SourceFallback.nextSource]
 * must return null so callers surface the failure instead of looping forever.
 */
class SourceFallbackTest {
    private fun src(api: String, url: String = "https://example/$api") =
        SearchSource(apiName = api, url = url, name = "Title", year = 2020, quality = "HD")

    private val a = src("RepoA")
    private val b = src("RepoB")
    private val c = src("RepoC")
    private val all = listOf(a, b, c)

    @Test
    fun `returns first untried source in ranked order`() {
        assertEquals("RepoB", SourceFallback.nextSource(all, "RepoA", emptySet())?.apiName)
    }

    @Test
    fun `skips everything already tried and the current source`() {
        val next = SourceFallback.nextSource(all, "RepoB", setOf("RepoA"))
        assertEquals("RepoC", next?.apiName)
    }

    @Test
    fun `continues to an untried source instead of looping back`() {
        // Player was on RepoA (burned), fell back to RepoB; asking again must
        // yield RepoC, not RepoA.
        assertEquals("RepoC", SourceFallback.nextSource(all, "RepoB", setOf("RepoA", "RepoB"))?.apiName)
    }

    @Test
    fun `returns null when only skipped sources remain (A-to-B-to-A loop terminates)`() {
        // Only RepoA and RepoB exist for this title; both were tried.
        // Asking again must NOT yield RepoA.
        val two = listOf(a, b)
        assertNull(SourceFallback.nextSource(two, "RepoB", setOf("RepoA", "RepoB")))
    }

    @Test
    fun `returns null when every source is exhausted`() {
        assertNull(SourceFallback.nextSource(all, "RepoC", setOf("RepoA", "RepoB", "RepoC")))
    }

    @Test
    fun `current source is excluded even if never added to tried set`() {
        // Safety net for callers that forget to add the current api to the tried set.
        assertNull(SourceFallback.nextSource(listOf(a), "RepoA", emptySet()))
    }

    @Test
    fun `missing source list returns null instead of crashing`() {
        assertNull(SourceFallback.nextSource(null, "RepoA", emptySet()))
    }

    @Test
    fun `sources keeps original ranked order among untried candidates`() {
        val next = SourceFallback.nextSource(all, "RepoA", setOf("RepoB"))
        assertSame(c, next)
    }
}
