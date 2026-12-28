package com.cinelab.ui.screens.detail

import org.junit.Assert.*
import org.junit.Test

class EpisodeProgressTest {
    @Test fun watchedThresholdRequiresValidDuration() {
        assertFalse(isEpisodeWatched(null))
        assertFalse(isEpisodeWatched(100L to 0L))
        assertFalse(isEpisodeWatched(89L to 100L))
        assertTrue(isEpisodeWatched(90L to 100L))
    }
    @Test fun nextEpisodeStaysInSameSeasonAndSkipsUnplayableEntries() {
        val episodes = listOf(EpisodeData(1, null, false, "one"), EpisodeData(2, null, false, null), EpisodeData(3, null, false, "three"))
        val seasons = listOf(SeasonData("one", episodes), SeasonData("dub", listOf(EpisodeData(1, null, false, "dub"))))
        assertEquals("three", nextEpisode(seasons, "one")?.url)
        assertNull(nextEpisode(seasons, "three"))
        assertNull(nextEpisode(seasons, "unknown"))
    }
    @Test fun normalizesStructuralUrlDifferencesButRejectsAmbiguity() {
        val one = EpisodeData(1, null, false, "https://EXAMPLE.com/show/ep1/?id=1")
        val two = EpisodeData(2, null, false, "https://example.com/show/ep2")
        val seasons = listOf(SeasonData("Season 1", listOf(one, two)))
        assertEquals(two, nextEpisode(seasons, "http://example.com/show/ep1?id=1#fragment"))
        assertNull(nextEpisode(seasons, "http://example.com/show/ep1?id=2"))
        assertNull(nextEpisode(seasons + SeasonData("Dub", listOf(one)), "http://example.com/show/ep1?id=1"))
    }
    @Test fun previousEpisodeRespectsSeasonBoundariesAndMissingUrls() {
        val a = EpisodeData(1, null, false, "one")
        val b = EpisodeData(2, null, false, "two")
        val seasons = listOf(SeasonData("Season 1", listOf(a, EpisodeData(2, null, false), b)),
            SeasonData("Season 2", listOf(EpisodeData(1, null, false, "three"))))
        assertEquals(a, previousEpisode(seasons, "two"))
        assertEquals(b, previousEpisode(seasons, "three"))
        assertNull(previousEpisode(seasons, "one"))
        assertNull(previousEpisode(listOf(SeasonData("Sub", listOf(a)), SeasonData("Dub", listOf(b))), "two"))
    }
    @Test fun advancesAcrossNumberedSeasonsButNotDubGroups() {
        val ep1 = EpisodeData(1, null, false, "one")
        val ep2 = EpisodeData(1, null, false, "two")
        assertEquals("two", nextEpisode(listOf(SeasonData("Season 1", listOf(ep1)), SeasonData("Season 2", listOf(ep2))), "one")?.url)
        assertNull(nextEpisode(listOf(SeasonData("Episodes", listOf(ep1)), SeasonData("Dub", listOf(ep2))), "one"))
    }

}
