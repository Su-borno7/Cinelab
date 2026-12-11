package com.lagradost.cloudstream3.ui.search

import com.fasterxml.jackson.annotation.JsonProperty
import com.lagradost.cloudstream3.AnimeSearchResponse
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.MovieSearchResponse
import com.lagradost.cloudstream3.SearchQuality
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.Score
import com.lagradost.cloudstream3.TvSeriesSearchResponse
import com.lagradost.cloudstream3.TvType
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import com.lagradost.cloudstream3.utils.Levenshtein
import java.text.Normalizer
import java.util.Locale

/**
 * A single provider (repository) that can supply a given title.
 *
 * Unified search results carry one [SearchSource] per original repository,
 * so a title found in N repositories keeps N sources attached to a single card.
 *
 * Deliberately holds only primitives / strings so it can be serialized
 * into fragment bundles and DataStore with both kotlinx.serialization and Jackson.
 */
@Serializable
data class SearchSource(
    @JsonProperty("apiName") @SerialName("apiName") val apiName: String,
    @JsonProperty("url") @SerialName("url") val url: String,
    /** The title as this specific provider spelled it, kept for disambiguation. */
    @JsonProperty("name") @SerialName("name") val name: String,
    @JsonProperty("year") @SerialName("year") val year: Int? = null,
    /** [SearchQuality] name, kept as a String to stay serializable. */
    @JsonProperty("quality") @SerialName("quality") val quality: String? = null,
)

/**
 * A single search-result card representing a title that may exist in several
 * repositories. Implements [SearchResponse] so the existing card binding,
 * quality filtering and navigation code work unchanged; [url] / [apiName]
 * always point to the currently selected (best ranked) source.
 *
 * @property sources every source (repository) that has this title, best ranked first.
 */
data class UnifiedSearchResponse(
    override val name: String,
    override val url: String,
    override val apiName: String,
    override var type: TvType?,
    override var posterUrl: String?,
    override var posterHeaders: Map<String, String>?,
    override var id: Int? = null,
    override var quality: SearchQuality? = null,
    override var score: Score? = null,
    var year: Int? = null,
    val sources: List<SearchSource>,
    /** Merged from the sources (anime cards): union of dub/sub statuses, or null when unknown/not anime. */
    var dubStatus: Set<com.lagradost.cloudstream3.DubStatus>? = null,
    var dubEpisodes: Int? = null,
    var subEpisodes: Int? = null,
    /** Merged from the sources (live cards): channel language ISO code, or null. */
    var lang: String? = null,
) : SearchResponse

@Serializable
data class SourceHealthEntry(
    @JsonProperty("successes") @SerialName("successes") val successes: Int = 0,
    @JsonProperty("failures") @SerialName("failures") val failures: Int = 0,
    @JsonProperty("totalLoadMs") @SerialName("totalLoadMs") val totalLoadMs: Long = 0,
) {
    val successRate: Float
        get() = (successes + 1f) / (successes + failures + 2f)

    val averageLoadMs: Long
        get() = if (successes > 0) totalLoadMs / successes else UNKNOWN_AVERAGE_LOAD_MS

    companion object {
        /** Assumed latency for providers without any data yet. */
        const val UNKNOWN_AVERAGE_LOAD_MS = 4_000L
        const val MAX_COUNT = 1_000
    }
}

@Serializable
internal data class SourceHealthSnapshot(
    @JsonProperty("entries") @SerialName("entries") val entries: Map<String, SourceHealthEntry> = emptyMap(),
)

@Serializable
internal data class LastWorkingSnapshot(
    @JsonProperty("entries") @SerialName("entries") val entries: Map<String, String> = emptyMap(),
)

/**
 * Persisted reliability statistics per provider (repository) and a cache of the last
 * known working source per title. Used to rank sources and to auto-select the most
 * stable provider when the user has not explicitly picked one.
 *
 * All operations are best-effort and never throw; a corrupt cache is simply treated
 * as empty.
 */
object SourceHealth {
    private const val HEALTH_KEY = "source_health_v1"
    private const val CACHE_KEY = "source_last_working_v1"
    private const val MAX_CACHE_ENTRIES = 300
    private const val MAX_LOAD_MS = 120_000L

    internal fun readHealth(): Map<String, SourceHealthEntry> = runCatching {
        CloudStreamApp.getKey<SourceHealthSnapshot>(HEALTH_KEY)?.entries ?: emptyMap()
    }.getOrDefault(emptyMap())

    internal fun readCache(): Map<String, String> = runCatching {
        CloudStreamApp.getKey<LastWorkingSnapshot>(CACHE_KEY)?.entries ?: emptyMap()
    }.getOrDefault(emptyMap())

    private fun writeHealth(map: Map<String, SourceHealthEntry>) {
        runCatching {
            CloudStreamApp.setKey(HEALTH_KEY, SourceHealthSnapshot(map))
        }
    }

    private fun writeCache(map: Map<String, String>) {
        runCatching {
            // LinkedHashMap keeps insertion order; drop eldest entries past the cap
            val trimmed = LinkedHashMap(map).let { linked ->
                while (linked.size > MAX_CACHE_ENTRIES) {
                    linked.remove(linked.keys.first())
                }
                linked.toMap()
            }
            CloudStreamApp.setKey(CACHE_KEY, LastWorkingSnapshot(trimmed))
        }
    }

    fun cachedLastWorking(cacheKey: String): String? = readCache()[cacheKey]

    /** Records a successful details/playback load for [apiName]. */
    fun recordSuccess(apiName: String, loadMs: Long) {
        val map = readHealth().toMutableMap()
        val entry = map[apiName] ?: SourceHealthEntry()
        map[apiName] = entry.copy(
            successes = (entry.successes + 1).coerceAtMost(SourceHealthEntry.MAX_COUNT),
            totalLoadMs = entry.totalLoadMs + loadMs.coerceIn(0L, MAX_LOAD_MS),
        )
        writeHealth(map)
    }

    /** Records a failed details/playback load for [apiName]. */
    fun recordFailure(apiName: String) {
        val map = readHealth().toMutableMap()
        val entry = map[apiName] ?: SourceHealthEntry()
        map[apiName] = entry.copy(
            failures = (entry.failures + 1).coerceAtMost(SourceHealthEntry.MAX_COUNT),
        )
        writeHealth(map)
    }

    /** Remembers that [apiName] successfully served [cacheKey] (also used when the user explicitly picks a source). */
    fun cacheLastWorking(cacheKey: String, apiName: String) {
        val map = LinkedHashMap(readCache())
        // re-insert to refresh recency
        map.remove(cacheKey)
        map[cacheKey] = apiName
        writeCache(map)
    }

    /**
     * Orders [sources] from most to least preferable.
     *
     * The source the user last successfully used (or explicitly picked) for this title
     * wins outright; otherwise providers are ranked by Laplace-smoothed success rate
     * with a small penalty for high average load latency. Ties keep the input order.
     */
    fun ranked(
        sources: List<SearchSource>,
        cacheKey: String,
        health: Map<String, SourceHealthEntry> = readHealth(),
        cache: Map<String, String> = readCache(),
    ): List<SearchSource> {
        if (sources.size <= 1) return sources
        val cached = cache[cacheKey]
        return sources.sortedByDescending { src ->
            val entry = health[src.apiName]
            val rate = entry?.successRate ?: 0.5f
            val latency = entry?.averageLoadMs ?: SourceHealthEntry.UNKNOWN_AVERAGE_LOAD_MS
            val latencyPenalty = (latency.toFloat() / 30_000f).coerceIn(0f, 0.4f)
            (if (cached == src.apiName) 1_000f else 0f) + rate - latencyPenalty
        }
    }
}

/**
 * Merges raw per-provider search results into one [UnifiedSearchResponse] per title.
 *
 * Duplicates are matched with a normalized key: the lowercased, accent-stripped,
 * punctuation-free title plus the release year when available. TMDB/IMDb ids are
 * intentionally NOT used as cross-repository keys because providers report opaque
 * provider-scoped integers, which could merge unrelated titles. A coarse type bucket
 * (live / audio / media) is added so e.g. a live channel does not merge into a movie.
 * Remakes with the same name but different years stay separate entries.
 */
object SearchUnifier {
    // Parenthetical / bracketed segments, e.g. "(2019)", "[Hindi Dubbed]"
    private val parenOrBracketRegex = Regex("\\([^)]*\\)|\\[[^]]*\\]")
    // Trailing qualifiers after a dash/pipe/slash separator, e.g. " - Hindi Dubbed",
    // "- EN", "| Dual Audio". Deliberately limited to language / dub / quality words
    // that providers append; a title legitimately containing one of these stays split.
    private val trailingQualifierRegex = Regex(
        "(?:\\s*[-–—|/\\\\:]\\s*(?:hindi|english|tamil|telugu|malayalam|kannada|marathi|bengali|bangla|punjabi|gujarati|urdu|nepali|sinhala|spanish|french|korean|japanese|chinese|thai|vietnamese|indonesian|dubbed|dual(?: audio)?|multi(?: audio)?|original|sub|subbed|uncut|uncensored|hd|cam|hdcam|camrip|webrip|web dl|web-dl|hdrip|dvdscr)\\b.*)+$",
        RegexOption.IGNORE_CASE,
    )
    // Unicode-aware: keeps letters and numbers from every script (Bengali, Japanese,
    // Arabic, ...) instead of stripping everything outside a-z0-9. Combining marks
    // (\p{M}) are also kept because Bengali vowel signs / virama are marks; the marks
    // that get dropped for ASCII-base sequences happen in [stripAsciiDiacritics].
    private val nonAlnumRegex = Regex("[^\\p{L}\\p{N}\\p{M}]+")
    private val spacesRegex = Regex("\\s+")
    private val trailingYearRegex = Regex("(?:^|\\s|\\()((?:19|20)\\d{2})\\s*\\)?$")

    /** True for Unicode marks (Mn/Me/Mc). */
    private fun isUnicodeMark(ch: Char): Boolean {
        val type = Character.getType(ch).toInt()
        return type == Character.NON_SPACING_MARK.toInt() ||
            type == Character.ENCLOSING_MARK.toInt() ||
            type == Character.COMBINING_SPACING_MARK.toInt()
    }

    // Release "markers": everything from the first marker onward is release junk and
    // is dropped wholesale ("Priyotoma (2023) Bengali Movie WEB-DL" -> "Priyotoma").
    // Language identity words and genre words are deliberately NOT markers:
    // "The English Patient" and "Bee Movie" are legitimate titles and must survive.
    private val firstParenRegex = Regex("[(\\[{]")
    private val firstSeparatorRegex = Regex("[|•·]")
    // Dub-format words: only markers when they sit inside a release tail, i.e. they are
    // followed by another marker token or sit at the very end of the string. "The Multi Man"
    // keeps "Multi"; "Mirzapur Dual Audio Hindi" cuts at "Dual".
    private val dubFormatTail =
        "480p|576p|720p|1080p|2160p|4k|8k|hdr|hdr10|dv|10bit|" +
            "webdl|web-dl|webrip|bluray|brrip|bdrip|hdrip|dvdrip|dvd|tvrip|dvdscr|" +
            "hdcam|hdcamrip|camrip|telesync|ts|" +
            "x264|x265|h264|h265|hevc|xvid|aac|ac3|dts|dd5\\.1|5\\.1|7\\.1|" +
            "dubbed|subbed|uhd|dual|multi|audio"
    private val dubFormatTagRegex = Regex(
        "(?:^|\\s)(?:dual|multi|audio)\\b(?=(?:\\s+(?:$dubFormatTail)\\b)|\\s*$)",
        RegexOption.IGNORE_CASE,
    )
    // An actual hard release tag as a standalone token: quality / resolution /
    // source / codec / dub format. Never part of a title.
    private val hardReleaseTagRegex = Regex(
        "(?:^|\\s)(?:480p|576p|720p|1080p|2160p|4k|8k|hdr|hdr10|dv|10bit|" +
            "webdl|web-dl|webrip|bluray|brrip|bdrip|hdrip|dvdrip|dvd|tvrip|dvdscr|" +
            "hdcam|hdcamrip|camrip|telesync|ts|" +
            "x264|x265|h264|h265|hevc|xvid|aac|ac3|dts|dd5\\.1|5\\.1|7\\.1|" +
            "dubbed|subbed)\\b",
        RegexOption.IGNORE_CASE,
    )
    // Paired size tag, e.g. "1.4GB", "700MB" (leading-separator anchored).
    private val sizeTagRegex = Regex("(?:^|\\s)\\d+([.,]\\d+)?\\s?[gm]b\\b", RegexOption.IGNORE_CASE)
    // A separator immediately followed by release junk ("Movie Name - Hindi Dubbed").
    private val separatorThenJunkRegex = Regex(
        "[-–—|/\\\\:]\\s*(?:hindi|english|tamil|telugu|malayalam|kannada|marathi|bengali|bangla|punjabi|gujarati|urdu|nepali|sinhala|spanish|french|korean|japanese|chinese|thai|vietnamese|indonesian|german|italian|dubbed|subbed|dual|multi|audio|" +
            "webdl|web-dl|webrip|bluray|brrip|bdrip|hdrip|dvdrip|dvdscr|hdcam|camrip|uhd|720p|1080p|2160p)\\b",
        RegexOption.IGNORE_CASE,
    )
    private val leadingSeparators = charArrayOf(' ', '-', '–', '—', ':', ',', '.', '|', '/', '\\')
    private val tokenTrimChars = charArrayOf(' ', '.', '-', ':', ',', '(', ')', '[', ']', '{', '}', '\'', '"')

    /**
     * Best-effort display title from a raw provider name. Display-only: never feed the
     * result into matching, dedup or ids.
     *
     * Cuts the title at the first release marker — an opening paren/bracket/brace, a
     * pipe/bullet separator, a hard release tag ("1080p", "WEB-DL", "x264", "Dual
     * Audio", a size tag like "1.4GB"), or a separator directly followed by release
     * junk (" - Hindi Dubbed") — and drops everything from there on. Whatever precedes
     * the cut is kept as-is: language words ("The English Patient") and genre words
     * ("Bee Movie") are never stripped before the cut. Numeric titles ("1917", "2012",
     * "Blade Runner 2049") are returned unchanged. Falls back to the original string
     * when nothing remains, so odd titles are never blanked out.
     */
    fun cleanDisplayTitle(raw: String, fallbackToRaw: Boolean = true): String {
        if (raw.isBlank()) return raw
        var cut = raw.length
        fun cutAt(index: Int) {
            if (index in 0 until cut) cut = index
        }
        firstParenRegex.find(raw)?.let { cutAt(it.range.first) }
        firstSeparatorRegex.find(raw)?.let { cutAt(it.range.first) }
        hardReleaseTagRegex.find(raw)?.let { cutAt(it.range.first) }
        dubFormatTagRegex.find(raw)?.let { cutAt(it.range.first) }
        sizeTagRegex.find(raw)?.let { cutAt(it.range.first) }
        separatorThenJunkRegex.find(raw)?.let { cutAt(it.range.first) }
        val head = raw.substring(0, cut)
        val kept = head.split(spacesRegex)
            .map { it.trim(*tokenTrimChars) }
            .filter { it.isNotEmpty() && it.any { ch -> ch.isLetterOrDigit() } }
            .joinToString(" ")
            .trim(*leadingSeparators)
            .trim()
        return if (fallbackToRaw) kept.ifBlank { raw.trim() } else kept
    }

    /**
     * Strips combining marks that belong to ASCII-base sequences (i.e. Latin diacritics:
     * "Amélie" -> "amelie") while leaving marks attached to non-ASCII bases (Bengali
     * vowel signs / virama, Devanagari matras, ...) intact so non-Latin scripts are not
     * reduced to a lossy consonant skeleton.
     */
    private fun stripAsciiDiacritics(lowered: String): String {
        val nfd = Normalizer.normalize(lowered, Normalizer.Form.NFD)
        val out = StringBuilder(nfd.length)
        var asciiBase = false
        for (ch in nfd) {
            when {
                Character.isLetterOrDigit(ch) -> {
                    out.append(ch)
                    asciiBase = ch.code < 128
                }
                isUnicodeMark(ch) -> {
                    if (!asciiBase) out.append(ch)
                }
                else -> {
                    out.append(ch)
                    asciiBase = false
                }
            }
        }
        return out.toString()
    }

    /**
     * Normalizes a title for bucketing/ranking. Never returns an empty string for a
     * non-empty title: titles like "1917", "2012", "[REC]" used to collapse into one
     * shared empty key, merging unrelated titles and disabling ranking.
     *
     * A trailing 19xx/20xx number is always dropped from the bucket key (multi-word
     * titles only): a title-embedded number is weak, often wrong, evidence of the
     * film's year ("Blade Runner 2049", "Wonder Woman 1984") and keeping it fragmented
     * the bucket. [unify] distinguishes remakes by clustering on the provider-reported
     * year instead, treating the title number only as weak evidence when no provider
     * year exists.
     */
    fun normalizeTitle(raw: String): String {
        val lowered = raw.trim().lowercase(Locale.ROOT)
        val stage1 = stripAsciiDiacritics(lowered)
            .replace(parenOrBracketRegex, " ")
            .replace(trailingQualifierRegex, " ")
        val stage2 = stripTrailingYear(stage1)
        val normalized = stage2
            .replace(nonAlnumRegex, " ")
            .replace(spacesRegex, " ")
            .trim()
        if (normalized.isNotEmpty()) return normalized
        // Degenerate key ("[REC]", "!!!"): keep the raw alphanumerics so the key
        // stays unique to this title instead of merging with every other empty title.
        val loose = stripAsciiDiacritics(lowered)
            .replace(nonAlnumRegex, " ")
            .replace(spacesRegex, " ")
            .trim()
        return loose.ifEmpty { lowered.trim() }
    }

    /** Weak evidence: a bare trailing 19xx/20xx number in the title, if any. */
    private fun trailingTitleYear(name: String): Int? =
        trailingYearRegex.find(name.trim())?.groupValues?.getOrNull(1)?.toIntOrNull()

    private fun stripTrailingYear(stage: String): String {
        val trimmed = stage.trim()
        if (trimmed.isEmpty()) return stage
        trailingYearRegex.find(trimmed) ?: return stage
        // A single-word title is never stripped ("1917", "2012", "1984").
        if (trimmed.split(spacesRegex).count { it.isNotEmpty() } < 2) return stage
        return stage.replace(trailingYearRegex, " ")
    }

    private fun typeBucket(type: TvType?): String = when (type) {
        TvType.Live -> "live"
        TvType.Music, TvType.AudioBook, TvType.Audio, TvType.Podcast -> "audio"
        else -> "media"
    }

    fun yearOf(response: SearchResponse): Int? = when (response) {
        is TvSeriesSearchResponse -> response.year
        is MovieSearchResponse -> response.year
        is AnimeSearchResponse -> response.year
        is UnifiedSearchResponse -> response.year
        else -> null
    }

    /**
     * Any year evidence for an entry: the provider's own year if present, else the
     * one embedded at the end of the title ("Inception 2010"). Used only for stable-id
     * synthesis; clustering distinguishes strong (provider) from weak (title) evidence.
     */
    fun keyYearOf(response: SearchResponse): Int? =
        yearOf(response) ?: trailingTitleYear(response.name)

    /** Bucket key that groups [group] came from (re-derived for id synthesis; deterministic). */
    private fun bucketKeyOf(group: List<SearchResponse>): String = displayKeyOf(group.first())

    /**
     * Deterministic id for a unified card, derived from the dedup bucket and the
     * year cluster. RecyclerView stable ids keep the grid anchored while results
     * are re-ranked/appended, and distinguish year clusters of the same title
     * (e.g. "Dune" 1984 vs 2021) that share a bucket key.
     */
    private fun stableCardId(bucketKey: String, year: Int?): Int {
        var h = -3750763034362895579L // large odd prime
        for (c in bucketKey) {
            h = 31 * h + c.code
        }
        h = 31 * h + (year ?: -1)
        return (h xor (h ushr 32)).toInt()
    }

    /** Coarse bucket key (name + type bucket); the year is handled by clustering in [unify]. */
    fun displayKeyOf(response: SearchResponse): String =
        "d:${normalizeTitle(response.name)}|${typeBucket(response.type)}"

    /**
     * Key used for the last-working-source cache. Deliberately ignores the year and
     * type because details pages do not always know them and provider reliability
     * for a title is generally year/type-agnostic.
     */
    fun cacheKeyOf(name: String): String {
        return "c:${normalizeTitle(name)}"
    }

    private fun sourceOf(response: SearchResponse): SearchSource = SearchSource(
        apiName = response.apiName,
        url = response.url,
        name = response.name,
        year = yearOf(response),
        quality = response.quality?.name,
    )

    private const val WHOLE_WORD_MATCH = 1f
    private const val WORD_PREFIX_MATCH = 0.5f
    private const val WORD_SUBSTRING_MATCH = 0.2f
    private const val TYPO_MATCH = 0.65f

    /**
     * Scores how well [queryToken] matches a single title token, typo tolerant:
     *  - exact match: 1.0
     *  - title token starts with the query token ("interstell" in "interstellar"): 0.5
     *  - mid-word substring ("iron" in "environment"): 0.2
     *  - high Levenshtein similarity ("intersteller" ~ "interstellar"): 0.65
     * Substring hits deliberately weigh far less than whole-word matches so a
     * partial hit never contributes a full token's worth of relevance.
     */
    private fun tokenScore(queryToken: String, titleToken: String): Float {
        if (queryToken == titleToken) return WHOLE_WORD_MATCH
        if (queryToken.length >= 4 && titleToken.startsWith(queryToken)) return WORD_PREFIX_MATCH
        if (queryToken.length >= 4 && titleToken.contains(queryToken)) return WORD_SUBSTRING_MATCH
        if (queryToken.length >= 4 && titleToken.length >= 4 &&
            Levenshtein.partialRatio(queryToken, titleToken) >= 78
        ) {
            return TYPO_MATCH
        }
        return 0f
    }

    /**
     * Scores how well [title] matches [query]; higher wins. Comparisons run on
     * normalized strings so Bengali/Japanese/Arabic queries match the same way
     * Latin ones do:
     *  - exact normalized match: 1000
     *  - normalized query is a word-bounded prefix of the title: 850
     *  - normalized query appears as a substring of the title: 700
     *  - otherwise: weighted fraction of query tokens covered by the title
     *    (whole-word = 1.0, prefix = 0.5, typo = 0.65, substring = 0.2),
     *    scaled to 600, minus a small penalty for longer titles.
     */
    fun relevanceScore(query: String, title: String): Int {
        val nq = normalizeTitle(query)
        val nt = normalizeTitle(title)
        if (nq.isEmpty() || nt.isEmpty()) return 0
        if (nt == nq) return 1000
        if (nt.startsWith("$nq ")) return 850
        if (nt.contains(nq)) return 700
        val qTokens = nq.split(' ').filter { it.isNotEmpty() }
        if (qTokens.isEmpty()) return 0
        val tTokens = nt.split(' ').filter { it.isNotEmpty() }.toSet()
        // Score each query token individually so one fuzzy miss doesn't zero the rest;
        // each token contributes the weight of its best title-token match
        var coverage = 0f
        for (qt in qTokens) {
            coverage += tTokens.maxOfOrNull { tokenScore(qt, it) } ?: 0f
        }
        if (coverage == 0f) return 0
        coverage /= qTokens.size
        val lengthPenalty = (tTokens.size - qTokens.size).coerceAtLeast(0)
        return (coverage * 600 - lengthPenalty).toInt().coerceAtLeast(1)
    }

    /**
     * Groups [items] into one [UnifiedSearchResponse] per unique title.
     *
     * Dedup runs in two stages:
     * 1. results are bucketed by normalized title + type bucket (the year is
     *    NOT part of this key, see stage 2);
     * 2. inside a bucket, entries are clustered by their known year (own year or
     *    trailing year parsed from the title). Entries without any year attach to
     *    the largest year cluster so a year-less hit from one provider merges with
     *    the same title that has a year in another provider. Remakes with different
     *    years stay separate cards.
     *
     * Group order matches first appearance in [items], unless [query] is given, in
     * which case the final list is ranked by [relevanceScore] (exact matches first,
     * loosely-matching titles last). Sources inside an entry are ranked best first.
     */
    fun unify(items: List<SearchResponse>, query: String? = null): List<UnifiedSearchResponse> {
        if (items.isEmpty()) return emptyList()
        val health = SourceHealth.readHealth()
        val cache = SourceHealth.readCache()

        val buckets = LinkedHashMap<String, MutableList<SearchResponse>>()
        for (item in items) {
            buckets.getOrPut(displayKeyOf(item)) { mutableListOf() }.add(item)
        }

        val ordered = mutableListOf<List<SearchResponse>>()
        for ((_, bucket) in buckets) {
            val strong = LinkedHashMap<Int, MutableList<SearchResponse>>()
            val weak = LinkedHashMap<Int, MutableList<SearchResponse>>()
            val none = mutableListOf<SearchResponse>()
            for (entry in bucket) {
                val providerYear = yearOf(entry)
                if (providerYear != null) {
                    strong.getOrPut(providerYear) { mutableListOf() }.add(entry)
                } else {
                    val titleYear = trailingTitleYear(entry.name)
                    if (titleYear != null) {
                        weak.getOrPut(titleYear) { mutableListOf() }.add(entry)
                    } else {
                        none.add(entry)
                    }
                }
            }

            if (strong.isEmpty()) {
                if (weak.isEmpty()) {
                    // No year evidence anywhere — nothing to split on
                    ordered += bucket
                    continue
                }
                // No provider years: the title-number is all we have, trust it as clusters
                val largestWeak = weak.entries.maxByOrNull { it.value.size }!!
                largestWeak.value.addAll(none)
                ordered += weak.values
                continue
            }

            // Weak title-year evidence joins the matching provider-year cluster when one
            // exists, otherwise the largest — a title number is not a reliable year on its
            // own ("Wonder Woman 1984" is 2020, "Blade Runner 2049" is 2017).
            val largest = strong.entries.maxByOrNull { it.value.size }!!
            for ((titleYear, list) in weak) {
                if (strong.containsKey(titleYear)) strong[titleYear]!!.addAll(list)
                else largest.value.addAll(list)
            }
            largest.value.addAll(none)
            ordered += strong.values
        }

        val unified = ordered.map { group ->
            buildUnified(group, health, cache, bucketKeyOf(group))
        }
        // Exact/near matches first, long tail of loosely-matching titles at the
        // bottom; stable so provider order is preserved among equally-scored entries
        return if (query.isNullOrBlank()) {
            unified
        } else {
            // Score once per entry; sortedByDescending would re-normalize the title
            // on every comparison (O(n log n) normalizations). Stable: provider
            // order is preserved among equally-scored entries.
            unified
                .map { entry -> entry to relevanceScore(query, entry.name) }
                .sortedByDescending { (_, score) -> score }
                .map { (entry, _) -> entry }
        }
    }

    private fun buildUnified(
        group: List<SearchResponse>,
        health: Map<String, SourceHealthEntry>,
        cache: Map<String, String>,
        bucketKey: String? = null,
    ): UnifiedSearchResponse {
        val type = group.firstOrNull { it.type != null }?.type
        val name = group.first().name.trim()

        // Best available metadata: poster/quality follow source rank order,
        // score is the maximum available, year is the first non-null.
        val sources = group
            .map { sourceOf(it) }
            .distinctBy { it.apiName + "::" + it.url }
        val ranked = SourceHealth.ranked(
            sources,
            cacheKeyOf(name),
            health,
            cache,
        )
        val byIdentity = group.associateBy { it.apiName + "::" + it.url }
        val rankedResponses = ranked.mapNotNull { byIdentity[it.apiName + "::" + it.url] }

        val posterSource = rankedResponses.firstOrNull { it.posterUrl != null }
        val posterHeadersSource = rankedResponses.firstOrNull { it.posterHeaders != null }

        // Merged dub/sub overlay for anime sources and language for live sources,
        // so unified cards keep the same badges individual cards would show
        val animeSources = group.filterIsInstance<AnimeSearchResponse>()
        val dubStatuses = animeSources
            .flatMap { it.dubStatus ?: emptySet() }
            .toSet()
            .ifEmpty { null }
        val dubEpisodes = animeSources.mapNotNull { it.episodes[com.lagradost.cloudstream3.DubStatus.Dubbed] }.maxOrNull()
        val subEpisodes = animeSources.mapNotNull { it.episodes[com.lagradost.cloudstream3.DubStatus.Subbed] }.maxOrNull()
        val lang = group.filterIsInstance<com.lagradost.cloudstream3.LiveSearchResponse>()
            .firstNotNullOfOrNull { it.lang }

        return UnifiedSearchResponse(
            name = name,
            url = ranked.first().url,
            apiName = ranked.first().apiName,
            type = type,
            posterUrl = posterSource?.posterUrl,
            posterHeaders = posterHeadersSource?.posterHeaders,
            id = stableCardId(
                bucketKey ?: bucketKeyOf(group),
                group.firstNotNullOfOrNull { keyYearOf(it) },
            ),
            quality = rankedResponses.firstNotNullOfOrNull { it.quality },
            score = group.mapNotNull { it.score }.maxByOrNull { it.toFloat(10) },
            year = group.firstNotNullOfOrNull { yearOf(it) },
            sources = ranked,
            dubStatus = dubStatuses,
            dubEpisodes = dubEpisodes,
            subEpisodes = subEpisodes,
            lang = lang,
        )
    }
}
