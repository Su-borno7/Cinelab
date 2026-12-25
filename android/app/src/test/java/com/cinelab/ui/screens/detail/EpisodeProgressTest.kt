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
    @Test fun advancesAcrossNumberedSeasonsButNotDubGroups() {
        val ep1 = EpisodeData(1, null, false, "one")
        val ep2 = EpisodeData(1, null, false, "two")
        assertEquals("two", nextEpisode(listOf(SeasonData("Season 1", listOf(ep1)), SeasonData("Season 2", listOf(ep2))), "one")?.url)
        assertNull(nextEpisode(listOf(SeasonData("Episodes", listOf(ep1)), SeasonData("Dub", listOf(ep2))), "one"))
    }

}
