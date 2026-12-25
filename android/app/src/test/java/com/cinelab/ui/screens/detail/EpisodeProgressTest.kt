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
}
