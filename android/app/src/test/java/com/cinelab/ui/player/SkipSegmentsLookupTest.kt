package com.cinelab.ui.player

import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class SkipSegmentsLookupTest {
    @Test fun `tv year match beats more popular exact titles and chooses most popular within year`() {
        val results = JSONArray("""[
            {"id":1,"name":"Example Show","first_air_date":"1999-01-01","popularity":200},
            {"id":2,"name":"Example Show","first_air_date":"2024-02-01","popularity":1},
            {"id":3,"name":"example show","first_air_date":"2024-10-01","popularity":8},
            {"id":4,"name":"Example Show Two","first_air_date":"2024-01-01","popularity":999}
        ]""")
        assertEquals(3L, selectTmdbMatch(results, "Example Show", "2024", episode = true))
        assertEquals(1L, selectTmdbMatch(results, "Example Show", "2010", episode = true))
        assertEquals(1L, selectTmdbMatch(results, "Example Show", null, episode = true))
    }

    @Test fun `movie selection uses release date and handles missing or invalid metadata`() {
        val results = JSONArray("""[
            {"id":10,"title":"The Movie","release_date":"2020-05-01","popularity":100},
            {"id":11,"title":"The Movie","release_date":"2023-06-01","popularity":2},
            {"id":0,"title":"The Movie","release_date":"2023-01-01","popularity":1000},
            {"id":12,"title":"Other","release_date":"2023-01-01","popularity":1000}
        ]""")
        assertEquals(11L, selectTmdbMatch(results, "The Movie", " 2023 ", episode = false))
        assertEquals(10L, selectTmdbMatch(results, "The Movie", "bad", episode = false))
        assertNull(selectTmdbMatch(results, "Unmatched", "2023", episode = false))
        assertNull(selectTmdbMatch(results, "", null, episode = false))
    }

    @Test fun `extracts first season number`() {
        listOf("Season 1", "Season 01", "S1", "S01", "1st Season").forEach {
            assertEquals(1, parseSeasonNumber(it))
        }
        assertNull(parseSeasonNumber("Specials"))
    }

    @Test fun `anilist interval fails fast until next lookup is allowed`() {
        assertTrue(canStartAniListRequest(null, 0))
        assertFalse(canStartAniListRequest(1_000, 3_099))
        assertTrue(canStartAniListRequest(1_000, 3_100))
        assertFalse(canStartAniListRequest(3_100, 1_000))
    }
    @Test fun `transient failures do not poison lookup cache`() = kotlinx.coroutines.test.runTest {
        val cache = SkipLookupCache<String>()
        val expected = listOf(SkipSegment(SkipKind.INTRO, 1000, 5000))
        var calls = 0
        assertTrue(cache.get("id", 1000) { calls++; null }.isEmpty())
        assertTrue(cache.get("id", 1000) { calls++; throw java.io.IOException() }.isEmpty())
        assertEquals(expected, cache.get("id", 1000) { calls++; expected })
        assertEquals(expected, cache.get("id", 1000) { error("cached lookup fetched again") })
        assertEquals(3, calls)
    }
}
