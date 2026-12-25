package com.cinelab.ui.screens.detail

/** Use the same provider/episode identity as the player progress store. */
internal fun isEpisodeWatched(progress: Pair<Long, Long>?): Boolean =
    progress != null && progress.second > 0 && progress.first.toDouble() / progress.second >= 0.9

/** Never cross into another season/dub bucket implicitly. */
internal fun nextEpisode(seasons: List<SeasonData>, currentUrl: String): EpisodeData? {
    for (season in seasons) {
        val index = season.episodes.indexOfFirst { it.url == currentUrl }
        if (index >= 0) return season.episodes.drop(index + 1).firstOrNull { !it.url.isNullOrBlank() }
    }
    return null
}
