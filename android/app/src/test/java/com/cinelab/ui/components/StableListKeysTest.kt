package com.cinelab.ui.components

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class StableListKeysTest {
    @Test fun `duplicates and hash collisions have unique keys stable on append`() {
        // "Aa" and "BB" intentionally have the same JVM string hash.
        val before = stableOccurrenceKeys(listOf("Aa", "BB", "Aa")) { it }
        val after = stableOccurrenceKeys(listOf("Aa", "BB", "Aa", "new")) { it }
        assertEquals(before, after.take(3))
        assertEquals(3, before.map { it.key }.toSet().size)
        assertNotEquals(before[0].key, before[1].key)
    }
}
