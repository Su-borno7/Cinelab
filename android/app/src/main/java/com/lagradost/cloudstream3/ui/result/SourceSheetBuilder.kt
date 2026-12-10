package com.lagradost.cloudstream3.ui.result

import android.content.Context
import com.lagradost.cloudstream3.R
import com.lagradost.cloudstream3.ui.search.SearchSource
import com.lagradost.cloudstream3.ui.search.SearchUnifier
import com.lagradost.cloudstream3.ui.search.SourceHealth
import com.lagradost.cloudstream3.utils.SingleSelectionHelper.SourceSheetItem
import kotlin.math.roundToInt

/**
 * Maps the sources a title was found in to rows for the source health sheet:
 * a green/amber/red dot and success stats from [SourceHealth], plus an accent
 * "Best source" label on the top ranked entry.
 */
internal fun buildSourceSheetItems(
    context: Context,
    data: ResultFragment.StoredData,
): List<SourceSheetItem> {
    val sources = data.sources
    if (sources.isEmpty()) return emptyList()

    val health = SourceHealth.readHealth()
    val best = SourceHealth.ranked(
        sources,
        SearchUnifier.cacheKeyOf(data.name),
        health,
    ).firstOrNull()

    return sources.map { source: SearchSource ->
        val entry = health[source.apiName]
        val plays = (entry?.successes ?: 0) + (entry?.failures ?: 0)

        val stats = if (entry == null || plays == 0) {
            context.getString(R.string.source_health_new)
        } else {
            context.getString(
                R.string.source_stats_format,
                (entry.successRate * 100).roundToInt(),
                entry.averageLoadMs / 1000.0
            )
        }
        val quality = source.quality?.takeIf { it.isNotBlank() }
        val statsWithQuality = listOfNotNull(stats, quality).joinToString(" · ")

        val healthLevel = when {
            entry == null || plays == 0 -> 0
            entry.successRate >= 0.75f -> 1
            entry.successRate >= 0.45f -> 2
            else -> 3
        }

        SourceSheetItem(
            name = source.apiName,
            stats = statsWithQuality,
            health = healthLevel,
            isBest = best != null && best.apiName == source.apiName && best.url == source.url,
        )
    }
}
