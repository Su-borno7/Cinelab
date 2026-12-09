package com.lagradost.cloudstream3.ui.search

import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.MovieSearchResponse
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvType
import com.lagradost.cloudstream3.newLiveSearchResponse
import com.lagradost.cloudstream3.newMovieSearchResponse
import com.lagradost.cloudstream3.newTvSeriesSearchResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Unit tests for [SearchUnifier]: dedup/merge behaviour across providers,
 * including non-Latin scripts (this fork targets Bengali-medium content).
 */
class SearchUnifierTest {
    private fun repo(repoName: String) = object : MainAPI() {
        override var name = repoName
    }

    private fun movie(
        api: MainAPI,
        title: String,
        url: String,
        year: Int? = null,
    ): MovieSearchResponse = api.newMovieSearchResponse(title, url, TvType.Movie) {
        this.year = year
    }

    @Test
    fun `normalizeTitle keeps Bengali letters`() {
        val normalized = SearchUnifier.normalizeTitle("পুষ্পা: দ্য রাইজ")
        assertTrue("Bengali letters must survive normalization, got '$normalized'", normalized.isNotBlank())
        assertTrue(normalized.contains("পুষ্প"))
    }

    @Test
    fun `normalizeTitle keeps Japanese and Arabic letters`() {
        assertEquals("鬼滅の刃", SearchUnifier.normalizeTitle("鬼滅の刃"))
        assertTrue(SearchUnifier.normalizeTitle("الفيل الأزرق").isNotBlank())
    }

    @Test
    fun `different Bengali titles do not collapse into one key`() {
        assertNotEquals(
            SearchUnifier.normalizeTitle("পুষ্পা: দ্য রাইজ"),
            SearchUnifier.normalizeTitle("পুষ্পা: দ্য রুল"),
        )
    }

    @Test
    fun `merges same title found in two providers`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Inception", "https://a/1", 2010),
            movie(b, "Inception", "https://b/2", 2010),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(listOf("RepoA", "RepoB").toSet(), unified.single().sources.map { it.apiName }.toSet())
    }

    @Test
    fun `year-less hit merges with year-full hit of the same title`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Dune", "https://a/1", 2021),
            movie(b, "Dune", "https://b/2", null),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
        assertEquals(2021, unified.single().year)
    }

    @Test
    fun `remakes with different years stay separate`() {
        val a = repo("RepoA")
        val items = listOf(
            movie(a, "Dune", "https://a/1995", 1995),
            movie(a, "Dune", "https://a/2021", 2021),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
    }

    @Test
    fun `yearless attaches to the largest year cluster`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val c = repo("RepoC")
        val d = repo("RepoD")
        val items = listOf(
            movie(a, "Dune", "https://a/2021", 2021),
            movie(b, "Dune", "https://b/2021", 2021),
            movie(c, "Dune", "https://c/1984", 1984),
            movie(d, "Dune", "https://d/null", null),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
        val years = unified.map { it.year to it.sources.size }
        assertTrue(years.contains(2021 to 3)) // yearless repo attaches to the majority cluster
        assertTrue(years.contains(1984 to 1))
    }

    @Test
    fun `trailing year in title is used for dedup`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val c = repo("RepoC")
        val items = listOf(
            movie(a, "Inception (2010)", "https://a/1", null),
            movie(b, "Inception 2010", "https://b/2", null),
            movie(c, "Inception", "https://c/3", 2010),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(3, unified.single().sources.size)
    }

    @Test
    fun `parenthesized dub qualifiers are ignored for dedup`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val c = repo("RepoC")
        val items = listOf(
            movie(a, "Hero (Hindi Dubbed)", "https://a/1", 2002),
            movie(b, "Hero [Bengali]", "https://b/2", 2002),
            movie(c, "Hero", "https://c/3", 2002),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(3, unified.single().sources.size)
    }

    @Test
    fun `dash-separated dub qualifiers are ignored for dedup`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Hero - Hindi Dubbed", "https://a/1", 2002),
            movie(b, "Hero", "https://b/2", 2002),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
    }

    @Test
    fun `movie and tv series share the media bucket and merge`() {
        val a = repo("RepoA")
        val a2 = repo("RepoA2")
        val items: List<SearchResponse> = listOf(
            movie(a, "Same Name", "https://a/movie", 2020),
            a2.newTvSeriesSearchResponse("Same Name", "https://a2/series", TvType.TvSeries) {
                year = 2020
            },
        )
        // Only the live/audio buckets are distinguished from the general media bucket;
        // a movie and a series with the same name+year merge (documented behavior).
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
    }

    @Test
    fun `live stream does not merge with a movie`() {
        val a = repo("RepoA")
        val items: List<SearchResponse> = listOf(
            movie(a, "Gaanbox", "https://a/movie", null),
            a.newLiveSearchResponse("Gaanbox", "https://a/live", TvType.Live) {
                lang = "bn"
            },
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
    }

    @Test
    fun `bengali titles from different providers merge into one card`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "পুষ্পা: দ্য রাইজ", "https://a/1", 2021),
            movie(b, "পুষ্পা: দ্য রাইজ", "https://b/2", 2021),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
    }

    @Test
    fun `distinct bengali titles produce distinct cards`() {
        val a = repo("RepoA")
        val items = listOf(
            movie(a, "পুষ্পা", "https://a/1", 2021),
            movie(a, "টুপাক", "https://a/2", 2021),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
    }

    @Test
    fun `sources are kept best ranked first and url comes from the best source`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Inception", "https://a/1", 2010),
            movie(b, "Inception", "https://b/2", 2010),
        )
        val unified = SearchUnifier.unify(items).single()
        // With no health data every provider ties at 0.5; first-seen order wins
        assertEquals("https://a/1", unified.url)
        assertEquals("RepoA", unified.sources.first().apiName)
        assertEquals(2, unified.sources.size)
    }
}

class SearchUnifierRankingTest {
    private fun repo(repoName: String) = object : MainAPI() {
        override var name = repoName
    }

    private fun movie(
        api: MainAPI,
        title: String,
        url: String,
        year: Int? = null,
    ): MovieSearchResponse = api.newMovieSearchResponse(title, url, TvType.Movie) {
        this.year = year
    }

    @Test
    fun `exact match outranks shared-token match`() {
        val a = repo("RepoA")
        // Provider returns the loose match first (its own relevance order); the
        // unifier must re-rank the exact title above it.
        val items = listOf(
            movie(a, "Fast and Furious Hobbs and Shaw", "https://a/hobbs", 2019),
            movie(a, "Pett Kata Shaw", "https://a/pett", 2024),
        )
        val unified = SearchUnifier.unify(items, "pett kata shaw")
        assertEquals("Pett Kata Shaw", unified.first().name)
    }

    @Test
    fun `word-bounded prefix outranks infix match`() {
        val a = repo("RepoA")
        val items = listOf(
            movie(a, "The Making of Top Gun", "https://a/making", 1986),
            movie(a, "Top Gun: Maverick", "https://a/maverick", 2022),
        )
        val unified = SearchUnifier.unify(items, "top gun")
        assertEquals("Top Gun: Maverick", unified.first().name)
    }

    @Test
    fun `full token coverage outranks partial coverage`() {
        val a = repo("RepoA")
        val items = listOf(
            movie(a, "Shaw Bros", "https://a/shaw", 1971),
            movie(a, "Pet Kata Shaw Express", "https://a/pet", 2010),
        )
        val unified = SearchUnifier.unify(items, "pet kata shaw")
        assertEquals("Pet Kata Shaw Express", unified.first().name)
    }

    @Test
    fun `relevanceScore basics`() {
        assertEquals(1000, SearchUnifier.relevanceScore("pet kata", "Pet Kata"))
        assertEquals(850, SearchUnifier.relevanceScore("pet kata", "Pet Kata Shaw"))
        assertEquals(700, SearchUnifier.relevanceScore("kata", "Pet Kata Shaw"))
        assertEquals(0, SearchUnifier.relevanceScore("xyz", "Pet Kata Shaw"))
        assertEquals(0, SearchUnifier.relevanceScore("", "Pet Kata Shaw"))
    }

    @Test
    fun `bengali query ranks bengali title first`() {
        val a = repo("RepoA")
        val items = listOf(
            movie(a, "Fast and Furious Hobbs and Shaw", "https://a/hobbs", 2019),
            movie(a, "পেটকাটা শ", "https://a/pet", 2024),
        )
        val unified = SearchUnifier.unify(items, "পেটকাটা শ")
        assertEquals("পেটকাটা শ", unified.first().name)
        assertEquals(0, SearchUnifier.relevanceScore("পেটকাটা শ", "Fast and Furious Hobbs and Shaw"))
    }
}

class SearchUnifierNumericTitlesTest {
    private fun repo(repoName: String) = object : MainAPI() {
        override var name = repoName
    }

    private fun movie(
        api: MainAPI,
        title: String,
        url: String,
        year: Int? = null,
    ): MovieSearchResponse = api.newMovieSearchResponse(title, url, TvType.Movie) {
        this.year = year
    }

    @Test
    fun `numeric-only titles keep their own key`() {
        val a = repo("RepoA")
        assertEquals("1917", SearchUnifier.normalizeTitle("1917"))
        assertEquals("2012", SearchUnifier.normalizeTitle("2012"))
        assertNotEquals(SearchUnifier.normalizeTitle("1917"), SearchUnifier.normalizeTitle("2012"))
    }

    @Test
    fun `1917 and 2012 render as separate cards`() {
        val a = repo("RepoA")
        val items = listOf(
            movie(a, "1917", "https://a/1917", 2019),
            movie(a, "2012", "https://a/2012", 2009),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
        assertTrue(unified.any { it.name == "1917" })
        assertTrue(unified.any { it.name == "2012" })
    }

    @Test
    fun `bracket-only titles do not collapse into an empty key`() {
        assertTrue(SearchUnifier.normalizeTitle("[REC]").isNotBlank())
        val a = repo("RepoA")
        val items = listOf(
            movie(a, "[REC]", "https://a/rec", 2007),
            movie(a, "2012", "https://a/2012", 2009),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
    }

    @Test
    fun `same numeric title from two providers merges`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "1917", "https://a/1917", 2019),
            movie(b, "1917", "https://b/1917", 2019),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
    }

    @Test
    fun `trailing number is dropped from the bucket key entirely`() {
        // Buckets ignore the title number; remakes are distinguished by clustering
        assertEquals("blade runner", SearchUnifier.normalizeTitle("Blade Runner 2049"))
        assertEquals("wonder woman", SearchUnifier.normalizeTitle("Wonder Woman 1984"))
        assertEquals("inception", SearchUnifier.normalizeTitle("Inception 2010"))
    }

    @Test
    fun `numeric-ending title reported with and without a year merges`() {
        // Provider 1 says "Wonder Woman 1984" (2020); provider 2 gives no year.
        // The weak title number must not split them into two cards.
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Wonder Woman 1984", "https://a/ww", 2020),
            movie(b, "Wonder Woman 1984", "https://b/ww", null),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
        assertEquals(2020, unified.single().year)
    }

    @Test
    fun `numeric-ending title reported with and without a year merges (Blade Runner)`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Blade Runner 2049", "https://a/br2049", 2017),
            movie(b, "Blade Runner 2049", "https://b/br2049", null),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
        assertEquals(2017, unified.single().year)
    }

    @Test
    fun `with no provider years, plain yearless title attaches to the weak title-year cluster`() {
        // No provider years at all: weak title-years form the clusters; a yearless,
        // numberless entry attaches to the largest (documented yearless rule).
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Blade Runner 2049", "https://a/br2049", null),
            movie(b, "Blade Runner", "https://b/br", null),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
    }

    @Test
    fun `with no provider years, two different weak title-year clusters stay separate`() {
        // e.g. providers that never report years: "Dune 1984" vs "Dune 2021"
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Dune 1984", "https://a/dune84", null),
            movie(b, "Dune 2021", "https://b/dune21", null),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
    }

    @Test
    fun `title with contradiction year stays a separate bucket per provider`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Blade Runner 2049", "https://a/br2049", 2017),
            movie(b, "Blade Runner 2049", "https://b/br2049", 2017),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
    }

    @Test
    fun `Blade Runner and Blade Runner 2049 stay separate even with matching title year hint`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Blade Runner", "https://a/br", 1982),
            movie(b, "Blade Runner 2049", "https://b/br2049", 2017),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(2, unified.size)
    }

    @Test
    fun `yearless trailing year still merges like before`() {
        // Providers that give no year: "Inception 2010" must merge with
        // "Inception" reported with year 2010.
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Inception 2010", "https://a/1", null),
            movie(b, "Inception", "https://b/2", 2010),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2010, unified.single().year)
    }

    @Test
    fun `bracket year in title dedups like before`() {
        val a = repo("RepoA")
        val b = repo("RepoB")
        val items = listOf(
            movie(a, "Inception (2010)", "https://a/1", null),
            movie(b, "Inception", "https://b/2", 2010),
        )
        val unified = SearchUnifier.unify(items)
        assertEquals(1, unified.size)
        assertEquals(2, unified.single().sources.size)
        assertEquals(2010, unified.single().year)
    }
}
