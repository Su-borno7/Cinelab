package com.lagradost.cloudstream3.utils

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BanglishTransliteratorTest {

    @Test
    fun `single mapped token transliterates`() {
        assertEquals("নাটক", BanglishTransliterator.transliterate("natok"))
    }

    @Test
    fun `single unmapped token returns null`() {
        assertNull(BanglishTransliterator.transliterate("xqzwv"))
    }

    @Test
    fun `mixed query below the majority rule returns null`() {
        // 1 of 3 tokens maps -> must not produce "এক tha tiger"
        assertNull(BanglishTransliterator.transliterate("ek tha tiger"))
    }

    @Test
    fun `mixed query at exactly half returns null`() {
        assertNull(BanglishTransliterator.transliterate("natok xqzwv"))
    }

    @Test
    fun `digits are neutral and do not count as matches`() {
        assertEquals("নাটক 2024", BanglishTransliterator.transliterate("natok 2024"))
        assertNull(BanglishTransliterator.transliterate("natok xqzwv 2024"))
    }

    @Test
    fun `digits-only query returns null`() {
        assertNull(BanglishTransliterator.transliterate("2024"))
    }

    @Test
    fun `bangla input returns null`() {
        assertNull(BanglishTransliterator.transliterate("নাটক"))
    }

    @Test
    fun `short tokens common in English or Hindi do not trigger alone`() {
        assertNull(BanglishTransliterator.transliterate("ma"))
        assertNull(BanglishTransliterator.transliterate("ek"))
        assertNull(BanglishTransliterator.transliterate("gan"))
        assertNull(BanglishTransliterator.transliterate("nil"))
        assertNull(BanglishTransliterator.transliterate("lal"))
    }

    @Test
    fun `short token in a multi-token majority still counts`() {
        assertEquals("মা বাবা", BanglishTransliterator.transliterate("ma baba"))
    }

    @Test
    fun `multi-token majority transliterates fully`() {
        assertEquals("নাটক ছবি", BanglishTransliterator.transliterate("natok chobi"))
    }

    @Test
    fun `suggestion label round-trips through unwrap`() {
        val label = BanglishTransliterator.suggestionLabel("নাটক")
        assertTrue(label.startsWith(BanglishTransliterator.BANGLISH_PREFIX))
        assertEquals("নাটক", BanglishTransliterator.unwrap(label))
    }
}
