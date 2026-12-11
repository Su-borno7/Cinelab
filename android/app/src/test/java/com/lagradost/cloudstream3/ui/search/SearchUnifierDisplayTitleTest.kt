package com.lagradost.cloudstream3.ui.search

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Unit tests for [SearchUnifier.cleanDisplayTitle], the display-only cleaner used by
 * the hero, search cards and the details header. Matching/dedup is unaffected by
 * these rules and is covered in [SearchUnifierTest].
 */
class SearchUnifierCleanTitleTest {

    @Test
    fun `strips bracketed year and release tags, cuts at pipe`() {
        assertEquals(
            "Priyotoma",
            SearchUnifier.cleanDisplayTitle("Priyotoma (2023) Bengali Movie WEB-DL | 1080p | 7.1"),
        )
    }

    @Test
    fun `numeric titles are returned unchanged`() {
        assertEquals("1917", SearchUnifier.cleanDisplayTitle("1917"))
        assertEquals("2012", SearchUnifier.cleanDisplayTitle("2012"))
        assertEquals("Blade Runner 2049", SearchUnifier.cleanDisplayTitle("Blade Runner 2049"))
    }

    @Test
    fun `bracket-only title falls back to the raw string`() {
        assertEquals("[REC]", SearchUnifier.cleanDisplayTitle("[REC]"))
    }

    @Test
    fun `only parenthesized year is removed`() {
        assertEquals("Dune", SearchUnifier.cleanDisplayTitle("Dune (2021)"))
    }

    @Test
    fun `punctuation separator token is dropped, colon trimmed`() {
        assertEquals(
            "Mission Impossible Dead Reckoning Part One",
            SearchUnifier.cleanDisplayTitle("Mission: Impossible – Dead Reckoning Part One (2023) WEB-DL 1080p"),
        )
    }

    @Test
    fun `english in the middle of a title is not stripped`() {
        assertEquals("The English Patient", SearchUnifier.cleanDisplayTitle("The English Patient"))
        assertEquals(
            "The English Patient",
            SearchUnifier.cleanDisplayTitle("The English Patient (1996)"),
        )
    }

    @Test
    fun `trailing genre word alone is not stripped`() {
        assertEquals("Bee Movie", SearchUnifier.cleanDisplayTitle("Bee Movie"))
        assertEquals("Jurassic Park Film", SearchUnifier.cleanDisplayTitle("Jurassic Park Film"))
    }

    @Test
    fun `original is not stripped from a title`() {
        assertEquals("The Original", SearchUnifier.cleanDisplayTitle("The Original (2017)"))
        assertEquals("Original Pirates", SearchUnifier.cleanDisplayTitle("Original Pirates"))
    }

    @Test
    fun `separator directly followed by release junk cuts the title there`() {
        assertEquals("Movie Name", SearchUnifier.cleanDisplayTitle("Movie Name - Hindi Dubbed"))
        assertEquals("Movie Name", SearchUnifier.cleanDisplayTitle("Movie Name | Hindi"))
    }

    @Test
    fun `hard release tag mid title cuts the title there`() {
        // "Bengali" sits before the first hard tag, so it stays - language words
        // are only dropped after the cut.
        assertEquals("Priyotoma Bengali", SearchUnifier.cleanDisplayTitle("Priyotoma Bengali WEB-DL"))
        assertEquals("Hello", SearchUnifier.cleanDisplayTitle("Hello 700MB"))
    }

    @Test
    fun `language word before the cut is kept`() {
        assertEquals(
            "Priyotoma Bengali",
            SearchUnifier.cleanDisplayTitle("Priyotoma Bengali (2023)"),
        )
    }

    @Test
    fun `language and trailing genre word are stripped`() {
        assertEquals("3 Idiots", SearchUnifier.cleanDisplayTitle("3 Idiots (2009) Hindi Movie"))
    }

    @Test
    fun `file size tag is removed`() {
        assertEquals("Hisaab", SearchUnifier.cleanDisplayTitle("Hisaab (2024) WEB-DL 1.4GB"))
        assertEquals("Hello", SearchUnifier.cleanDisplayTitle("Hello 700MB"))
    }

    @Test
    fun `source quality and resolution are removed`() {
        assertEquals(
            "Train to Busan",
            SearchUnifier.cleanDisplayTitle("Train to Busan (2016) 1080p WEB-DL"),
        )
    }

    @Test
    fun `bengali-only title with tags collapses to the name`() {
        assertEquals("আনন্দ", SearchUnifier.cleanDisplayTitle("আনন্দ (2012) Bangla Movie"))
    }

    @Test
    fun `japanese-only title with parenthesized year keeps the name`() {
        assertEquals("君の名は。", SearchUnifier.cleanDisplayTitle("君の名は。 (2016)"))
    }

    @Test
    fun `title that is only a year in parentheses falls back to raw`() {
        assertEquals("(2023)", SearchUnifier.cleanDisplayTitle("(2023)"))
    }

    @Test
    fun `codec and audio tags are removed`() {
        assertEquals(
            "The Dark Knight",
            SearchUnifier.cleanDisplayTitle("The Dark Knight (2008) [720p] x264"),
        )
    }

    @Test
    fun `multiple spaces collapse around removals`() {
        assertEquals(
            "Interstellar",
            SearchUnifier.cleanDisplayTitle("Interstellar    (2014)         WEB-DL"),
        )
    }

    @Test
    fun `dual audio release tags are removed`() {
        assertEquals(
            "Mirzapur",
            SearchUnifier.cleanDisplayTitle("Mirzapur (2018) Dual Audio WEB-DL"),
        )
        assertEquals(
            "Zindagi",
            SearchUnifier.cleanDisplayTitle("Zindagi (2011) Dual Audio Hindi"),
        )
    }

    @Test
    fun `dual audio tail without parentheses is cut`() {
        assertEquals(
            "Mirzapur",
            SearchUnifier.cleanDisplayTitle("Mirzapur Dual Audio Hindi 2018"),
        )
    }

    @Test
    fun `multi and audio in the middle of a title are kept`() {
        assertEquals("The Multi Man", SearchUnifier.cleanDisplayTitle("The Multi Man"))
        assertEquals("Audio Wave", SearchUnifier.cleanDisplayTitle("Audio Wave"))
    }

    @Test
    fun `leading genre word is kept`() {
        assertEquals("Movie Night", SearchUnifier.cleanDisplayTitle("Movie Night"))
    }

    @Test
    fun `empty input is returned as-is`() {
        assertEquals("", SearchUnifier.cleanDisplayTitle(""))
    }
}
