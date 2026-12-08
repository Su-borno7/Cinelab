package com.lagradost.cloudstream3.ui.player

import com.lagradost.cloudstream3.ui.search.SearchSource

/**
 * Selection logic for the automatic source fallback, shared by the details
 * view model (load failed) and the player (link extraction failed) so the
 * tried-set semantics are identical on both paths.
 */
object SourceFallback {
    /**
     * Returns the next source to try, in list order (best ranked first), skipping
     * everything in [triedSources] and [currentApiName]. Returns null when every
     * known source was already tried — callers must then surface the failure
     * instead of switching again (which previously let A→B→A ping-pong forever).
     */
    fun nextSource(
        all: List<SearchSource>?,
        currentApiName: String?,
        triedSources: Set<String>,
    ): SearchSource? {
        val sources = all ?: return null
        val tried = if (currentApiName == null) triedSources else triedSources + currentApiName
        return sources.firstOrNull { it.apiName !in tried }
    }
}
