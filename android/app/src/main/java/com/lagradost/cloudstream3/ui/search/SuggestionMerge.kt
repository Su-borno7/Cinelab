package com.lagradost.cloudstream3.ui.search

/**
 * Pure helpers for building the suggestion list shown while the user types.
 *
 * The suggestion row used to depend on exactly one source (the TMDB search API),
 * so a missing API key, a network failure — or simply a title TMDB doesn't know —
 * meant the user saw nothing while typing. The merged list now starts from the
 * user's own search history (always available, offline, no key), then falls back
 * to TMDB for breadth. Ordering: Banglish variant first (kept from the original
 * behavior), then local history matches (most relevant to this user), then TMDB.
 */
object SuggestionMerge {

    /**
     * Recent-history entries whose text contains [query] (case-insensitive
     * substring), most recent first, duplicates collapsed case-insensitively,
     * capped at [limit]. Unlike the TMDB source this works with no network and
     * no API key, and it can suggest even titles TMDB has never heard of.
     */
    fun localSuggestions(
        history: List<SearchHistoryItem>,
        query: String,
        limit: Int = 5,
    ): List<String> {
        val q = query.trim()
        if (q.length < 2) return emptyList()
        val seen = HashSet<String>()
        val out = ArrayList<String>()
        for (item in history.sortedByDescending { it.searchedAt }) {
            val text = item.searchText.trim()
            if (text.isEmpty()) continue
            val lower = text.lowercase()
            if (seen.contains(lower)) continue
            if (!lower.contains(q.lowercase())) continue
            seen.add(lower)
            out.add(text)
            if (out.size >= limit) break
        }
        return out
    }

    /**
     * The most recent distinct history entries, newest first, capped at [limit].
     * Used as the last-resort suggestion list so the suggestion row is not a black
     * void just because nothing else matched (e.g. without a TMDB key).
     */
    fun recentHistory(
        history: List<SearchHistoryItem>,
        limit: Int = 5,
    ): List<String> {
        val seen = HashSet<String>()
        val out = ArrayList<String>()
        for (item in history.sortedByDescending { it.searchedAt }) {
            val text = item.searchText.trim()
            if (text.isEmpty()) continue
            val lower = text.lowercase()
            if (!seen.add(lower)) continue
            out.add(text)
            if (out.size >= limit) break
        }
        return out
    }

    /**
     * Merge the three suggestion sources into one list, preserving a stable
     * priority (banglish → local → remote), dropping blanks and case-insensitive
     * duplicates, and capping the total at [cap].
     */
    fun merge(
        banglish: String?,
        local: List<String>,
        remote: List<String>,
        cap: Int = 10,
    ): List<String> {
        val out = ArrayList<String>()
        val seen = HashSet<String>()
        fun add(raw: String?) {
            val t = raw?.trim().orEmpty()
            if (t.isEmpty()) return
            val lower = t.lowercase()
            if (!seen.add(lower)) return
            out.add(t)
        }
        add(banglish)
        for (s in local) {
            add(s)
            if (out.size >= cap) return out
        }
        for (s in remote) {
            add(s)
            if (out.size >= cap) return out
        }
        return out
    }
}
