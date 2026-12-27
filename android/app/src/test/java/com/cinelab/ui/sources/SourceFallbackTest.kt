package com.cinelab.ui.sources

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SourceFallbackTest {
    @Test fun `requested first then healthy backups and stop after success`() = runTest {
        val a = ProviderSource("A", "a")
        val b = ProviderSource("B", "b")
        val c = ProviderSource("C", "c")
        val health = mapOf("B" to SourceHealth(failures = 3), "C" to SourceHealth(successes = 3))
        val order = fallbackOrder(a, listOf(b, c, a, c), { health[it] ?: SourceHealth() })
        assertEquals(listOf("A", "C", "B"), order.map { it.name })
        val attempts = mutableListOf<String>()
        val result = firstSuccessfulSource(order, onAttempt = { _, source -> attempts.add(source.name) }) {
            if (it.name == "C") "ready" else null
        }
        assertEquals(listOf("A", "C"), attempts)
        assertEquals(SourceAttempt(c, "ready"), result)
        assertNull(firstSuccessfulSource(order) { null as String? })
    }

    @Test fun `cancellation does not fall through to another provider`() = runTest {
        var count = 0
        try {
            firstSuccessfulSource<String>(listOf(ProviderSource("A", "a"), ProviderSource("B", "b"))) {
                count++
                throw CancellationException("cancel")
            }
        } catch (_: CancellationException) { }
        assertEquals(1, count)
        assertTrue(count < 2)
    }
    @Test fun `episode fallback never guesses across ambiguous seasons or numbers`() {
        val detail = com.cinelab.ui.screens.detail.DetailData("Show", null, null, null, null, null, null,
            "Series", null, emptyList(), emptyList(), listOf(
                com.cinelab.ui.screens.detail.SeasonData("Season 1", listOf(
                    com.cinelab.ui.screens.detail.EpisodeData(1, "Pilot", false, "episode-one"),
                    com.cinelab.ui.screens.detail.EpisodeData(2, "Two", false, "episode-two"),
                )),
            ), emptyList())
        assertEquals("episode-two", backupEpisodeUrl(detail, "season 1", 2))
        assertNull(backupEpisodeUrl(detail, "Season 2", 2))
        assertNull(backupEpisodeUrl(detail, "Season 1", 0))
        val duplicate = detail.copy(seasons = detail.seasons + detail.seasons.first())
        assertNull(backupEpisodeUrl(duplicate, "Season 1", 2))
    }

}
