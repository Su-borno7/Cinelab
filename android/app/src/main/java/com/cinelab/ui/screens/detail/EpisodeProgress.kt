package com.cinelab.ui.screens.detail

/** Use the same provider/episode identity as the player progress store. */
internal fun isEpisodeWatched(progress: Pair<Long, Long>?): Boolean =
    progress != null && progress.second > 0 && progress.first.toDouble() / progress.second >= 0.9

/** Cross numbered seasons only; anime dub/language buckets must not be mixed. */
internal fun episodePosition(seasons: List<SeasonData>, currentUrl: String): Pair<Int, Int>? {
    val exact = seasons.flatMapIndexed { seasonIndex, season ->
        season.episodes.mapIndexedNotNull { index, episode ->
            if (episode.url == currentUrl) seasonIndex to index else null
        }
    }
    val matches = if (exact.isNotEmpty()) exact else {
        val normalized = normalizedEpisodeUrl(currentUrl) ?: return null
        seasons.flatMapIndexed { seasonIndex, season ->
            season.episodes.mapIndexedNotNull { index, episode ->
                if (episode.url?.let(::normalizedEpisodeUrl) == normalized) seasonIndex to index else null
            }
        }
    }
    // Do not jump between language buckets when normalization is ambiguous.
    return matches.singleOrNull()
}

internal fun nextEpisode(seasons: List<SeasonData>, currentUrl: String): EpisodeData? {
    val (seasonIndex, index) = episodePosition(seasons, currentUrl) ?: return null
    val season = seasons[seasonIndex]
    val sameSeason = season.episodes.drop(index + 1).firstOrNull { !it.url.isNullOrBlank() }
    if (sameSeason != null) return sameSeason
    val next = seasons.getOrNull(seasonIndex + 1) ?: return null
    val numberedSeason = Regex("^Season [0-9]+$")
    if (numberedSeason.matches(season.name) && numberedSeason.matches(next.name)) {
        return next.episodes.firstOrNull { !it.url.isNullOrBlank() }
    }
    return null
}

internal fun previousEpisode(seasons: List<SeasonData>, currentUrl: String): EpisodeData? {
    val (seasonIndex, index) = episodePosition(seasons, currentUrl) ?: return null
    val season = seasons[seasonIndex]
    season.episodes.take(index).lastOrNull { !it.url.isNullOrBlank() }?.let { return it }
    val previous = seasons.getOrNull(seasonIndex - 1) ?: return null
    val numbered = Regex("^Season [0-9]+$")
    return if (numbered.matches(season.name) && numbered.matches(previous.name))
        previous.episodes.lastOrNull { !it.url.isNullOrBlank() } else null
}

/** Normalize only structural URL differences, retaining query parameters as episode identity. */
private fun normalizedEpisodeUrl(value: String): String? {
    return try {
    val uri = java.net.URI(value.trim()).normalize()
    val host = uri.host?.lowercase(java.util.Locale.ROOT) ?: return null
    val scheme = uri.scheme?.lowercase(java.util.Locale.ROOT) ?: return null
    if (scheme != "http" && scheme != "https") return null
    val path = uri.rawPath.orEmpty().trimEnd('/').ifEmpty { "/" }
    val port = if (uri.port == 80 || uri.port == 443 || uri.port == -1) "" else ":${uri.port}"
    "$host$port$path${uri.rawQuery?.let { "?$it" }.orEmpty()}"
    } catch (_: Exception) { null }
}
