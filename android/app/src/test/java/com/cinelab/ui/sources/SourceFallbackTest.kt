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
            firstSuccessfulSource(listOf(ProviderSource("A", "a"), ProviderSource("B", "b"))) {
                count++
                throw CancellationException("cancel")
            }
        } catch (_: CancellationException) { }
        assertEquals(1, count)
        assertTrue(count < 2)
    }
}
