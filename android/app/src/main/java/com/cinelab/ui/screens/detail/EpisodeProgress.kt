package com.cinelab.ui.screens.detail

/** Use the same provider/episode identity as the player progress store. */
internal fun isEpisodeWatched(progress: Pair<Long, Long>?): Boolean =
    progress != null && progress.second > 0 && progress.first.toDouble() / progress.second >= 0.9

/** Cross numbered seasons only; anime dub/language buckets must not be mixed. */
internal fun nextEpisode(seasons: List<SeasonData>, currentUrl: String): EpisodeData? {
    for ((seasonIndex, season) in seasons.withIndex()) {
        val index = season.episodes.indexOfFirst { it.url == currentUrl }
        if (index < 0) continue
        val sameSeason = season.episodes.drop(index + 1).firstOrNull { !it.url.isNullOrBlank() }
        if (sameSeason != null) return sameSeason
        val next = seasons.getOrNull(seasonIndex + 1) ?: return null
        val numberedSeason = Regex("^Season [0-9]+$")
        if (numberedSeason.matches(season.name) && numberedSeason.matches(next.name)) {
            return next.episodes.firstOrNull { !it.url.isNullOrBlank() }
        }
        return null
    }
    return null
}
