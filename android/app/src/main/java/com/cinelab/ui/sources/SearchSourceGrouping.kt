package com.cinelab.ui.sources

import com.cinelab.ui.components.PosterItem
import java.text.Normalizer
import java.util.Locale

/** Canonicalized conservatively: punctuation/spacing/case differ, but editions remain distinct. */
internal fun normalizeSearchTitle(title: String): String =
    Normalizer.normalize(title, Normalizer.Form.NFKC).lowercase(Locale.ROOT)
        .replace(Regex("[^\\p{L}\\p{N}]+"), " ").trim().replace(Regex("\\s+"), " ")

internal fun normalizeSearchType(type: String?): String = when (val value = type.orEmpty().trim().lowercase(Locale.ROOT)) {
    "movie" -> "movie"
    "tvseries", "series", "tv series" -> "series"
    "anime" -> "anime"
    "animemovie", "anime movie" -> "anime movie"
    else -> value
}

internal data class TitleKey(val title: String, val year: String, val type: String) {
    // JSON encoding elsewhere is not based on separators in untrusted titles.
    fun preferenceKey(): String = "${title.length}:$title${year.length}:$year${type.length}:$type"
}

internal fun titleKey(item: PosterItem): TitleKey = TitleKey(
    normalizeSearchTitle(item.title), item.year.orEmpty().trim(), normalizeSearchType(item.typeLabel),
)

internal data class SearchSourceGroup(val key: TitleKey, val sources: List<PosterItem>) {
    val poster: PosterItem get() = sources.first()
    val sourceCount: Int get() = sources.mapNotNull { it.providerName?.takeIf(String::isNotBlank) }.distinct().size
}

/** Known metadata must agree exactly; missing metadata is not a wildcard for remakes. */
internal fun groupSearchResults(items: List<PosterItem>): List<SearchSourceGroup> {
    val groups = linkedMapOf<TitleKey, MutableList<PosterItem>>()
    items.forEach { item ->
        val key = titleKey(item)
        // Never collapse unrelated blank titles.
        val safeKey = if (key.title.isBlank()) key.copy(title = "__untitled__ ${item.id}") else key
        // The same poster provides evidence for joining incomplete metadata, but never
        // override conflicting known years or types (remakes and different formats).
        val compatibleKey = if (key.title.isNotBlank() && !item.posterUrl.isNullOrBlank()) {
            groups.entries.firstOrNull { (_, existing) ->
                existing.all { other ->
                    val otherKey = titleKey(other)
                    otherKey.title == key.title && other.posterUrl == item.posterUrl &&
                        (key.year.isBlank() || otherKey.year.isBlank() || key.year == otherKey.year) &&
                        (key.type.isBlank() || otherKey.type.isBlank() || key.type == otherKey.type)
                }
            }?.key
        } else null
        val sources = groups.getOrPut(compatibleKey ?: safeKey) { mutableListOf() }
        val duplicate = sources.any { existing ->
            if (!item.providerName.isNullOrBlank()) existing.providerName == item.providerName
            else existing.id == item.id
        }
        if (!duplicate) sources.add(item)
    }
    return groups.map { (key, sources) -> SearchSourceGroup(key, sources) }
}

/** Exact and complete word matches outrank partial provider results. */
internal fun rankSearchResults(groups: List<SearchSourceGroup>, query: String): List<SearchSourceGroup> {
    val normalized = normalizeSearchTitle(query)
    val words = normalized.split(' ').filter { it.isNotBlank() }.distinct()
    if (words.isEmpty()) return groups
    return groups.sortedByDescending { group ->
        val title = group.key.title
        val titleWords = title.split(' ').toSet()
        when {
            title == normalized -> 3
            words.all { it in titleWords } -> 2
            words.any { it in titleWords } -> 1
            else -> 0
        }
    }
}
