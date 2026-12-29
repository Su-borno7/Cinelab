package com.cinelab.ui.screens.explore

import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class TmdbExploreRepositoryTest {
    @Test fun `parses trending movies tv and missing metadata`() {
        val results = parseExploreTitles("""{"results":[
          {"id":1,"media_type":"movie","title":"Movie","poster_path":"/one.jpg","release_date":"2023-05-01"},
          {"id":2,"media_type":"tv","name":"Series"},
          {"id":3,"media_type":"person","name":"Person"}] }""", "all")
        assertEquals(2, results.size)
        assertEquals("2023", results[0].year)
        assertEquals("https://image.tmdb.org/t/p/w342/one.jpg", results[0].posterUrl)
        assertEquals("Series", results[1].typeLabel)
        assertNull(results[1].posterUrl)
        assertNull(results[1].year)
        assertEquals("Movie", parseExploreTitles("""{"results":[{"id":5,"title":"A"}]}""", "movie").single().typeLabel)
        assertEquals("Series", parseExploreTitles("""{"results":[{"id":6,"name":"B"}]}""", "tv").single().typeLabel)
    }
    @Test fun `genres and missing key`() {
        assertEquals(ExploreGenre(7, "Drama", "tv"), parseExploreGenres("""{"genres":[{"id":7,"name":"Drama"}]}""", "tv").single())
        assertFalse(exploreAvailable("   "))
        assertTrue(exploreAvailable("x"))
    }
}
