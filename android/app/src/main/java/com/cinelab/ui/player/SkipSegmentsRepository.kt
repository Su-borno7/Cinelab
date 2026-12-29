package com.cinelab.ui.player

import com.cinelab.ui.screens.detail.DetailData
import com.cinelab.ui.sources.normalizeSearchTitle
import com.lagradost.cloudstream3.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal data class SkipLookup(val detail: DetailData, val isEpisode: Boolean, val season: Int?, val episode: Int?, val durationMs: Long)

private val seasonNumberPattern = Regex("[0-9]+")
internal fun parseSeasonNumber(name: String?): Int? = name?.let { seasonNumberPattern.find(it)?.value?.toIntOrNull() }

private val imdbIdPattern = Regex("tt[0-9]+")
private const val ANILIST_MIN_INTERVAL_MS = 2_100L

/** Exact title first; prefer the supplied year, then the most popular valid candidate. */
internal fun selectTmdbMatch(results: JSONArray, title: String, year: String?, episode: Boolean): Long? {
    val normalizedTitle = normalizeSearchTitle(title)
    if (normalizedTitle.isBlank()) return null
    val requestedYear = year?.trim()?.takeIf { it.length == 4 && it.all(Char::isDigit) }
    val titleField = if (episode) "name" else "title"
    val dateField = if (episode) "first_air_date" else "release_date"
    val matches = (0 until results.length()).mapNotNull { results.optJSONObject(it) }.filter {
        it.optLong("id", 0L) > 0L && normalizeSearchTitle(it.optString(titleField)) == normalizedTitle
    }
    val yearMatches = if (requestedYear == null) emptyList() else matches.filter {
        it.optString(dateField).take(4) == requestedYear
    }
    return (yearMatches.ifEmpty { matches }).maxByOrNull {
        it.optDouble("popularity", 0.0).takeIf(Double::isFinite) ?: 0.0
    }?.optLong("id")
}

/** A too-recent request is declined, not delayed into the caller's timeout. */
internal fun canStartAniListRequest(lastRequestMs: Long?, nowMs: Long): Boolean =
    lastRequestMs == null || (nowMs >= lastRequestMs && nowMs - lastRequestMs >= ANILIST_MIN_INTERVAL_MS)

/** Cache successful lookups only. Null, timeout and failures remain retryable. */
internal class SkipLookupCache<K : Any> {
    private val values = ConcurrentHashMap<K, List<SkipSegment>>()
    suspend fun get(key: K, timeoutMs: Long, load: suspend () -> List<SkipSegment>?): List<SkipSegment> {
        values[key]?.let { return it }
        return try {
            withTimeoutOrNull(timeoutMs) { load() }?.also {
                if (values.size > 200) values.clear()
                values[key] = it
            } ?: run {
                android.util.Log.d("SkipSegments", "Lookup timed out or unresolved")
                emptyList()
            }
        } catch (e: CancellationException) { throw e } catch (_: Exception) {
            android.util.Log.d("SkipSegments", "Lookup failed (network or invalid response)")
            emptyList()
        }
    }
}

/** Best effort only; no result or network failure must ever block playback. */
internal object SkipSegmentsRepository {
    private val client = OkHttpClient.Builder().callTimeout(4, TimeUnit.SECONDS).build()
    private val cache = SkipLookupCache<SkipLookup>()
    private val animeIds = ConcurrentHashMap<String, Int>()
    private val animeLock = Mutex()
    private var lastAnimeRequestMs: Long? = null

    suspend fun get(lookup: SkipLookup): List<SkipSegment> {
        if (lookup.durationMs <= 0 || (lookup.isEpisode && (lookup.season == null || lookup.episode == null))) return emptyList()
        return withContext(Dispatchers.IO) {
            cache.get(lookup, 10_000L) { fetch(lookup) }
        }
    }

    private suspend fun fetch(lookup: SkipLookup): List<SkipSegment>? {
        val detail = lookup.detail
        val anime = detail.typeLabel?.contains("anime", ignoreCase = true) == true ||
            detail.typeLabel?.equals("OVA", ignoreCase = true) == true
        if (anime && lookup.isEpisode) {
            val malId = detail.malId?.toIntOrNull() ?: findMalId(detail.title) ?: return null
            if (malId <= 0 || lookup.episode == null || lookup.episode <= 0) return emptyList()
            val url = "https://api.aniskip.com/v2/skip-times/$malId/${lookup.episode}".toHttpUrl().newBuilder()
                .addQueryParameter("types", "op").addQueryParameter("types", "ed")
                .addQueryParameter("types", "recap").addQueryParameter("types", "mixed-op")
                .addQueryParameter("types", "mixed-ed").addQueryParameter("episodeLength", (lookup.durationMs / 1000).toString()).build()
            android.util.Log.d("SkipSegments", "Query AniSkip malId=$malId episode=${lookup.episode}")
            val response = getResponse(Request.Builder().url(url).build()) ?: return null
            return parseAniSkipHttpResponse(response.status, response.body, lookup.durationMs).also {
                android.util.Log.d("SkipSegments", "AniSkip segments=${it.size}")
            }
        }
        var tmdb = detail.tmdbId?.toLongOrNull()?.takeIf { it > 0 }
        var imdb = detail.imdbId?.takeIf { it.matches(imdbIdPattern) }
        var tvdb = detail.tvdbId?.toLongOrNull()?.takeIf { it > 0 }
        if (tmdb == null && imdb == null && tvdb == null && BuildConfig.TMDB_API_KEY.isNotBlank()) {
            tmdb = searchTmdb(detail.title, detail.year, lookup.isEpisode)
        }
        if (tmdb != null && imdb == null && BuildConfig.TMDB_API_KEY.isNotBlank()) {
            val ids = externalIds(tmdb, lookup.isEpisode)
            imdb = ids?.optString("imdb_id")?.takeIf { it.matches(imdbIdPattern) }
            tvdb = ids?.optLong("tvdb_id", 0)?.takeIf { it > 0 }
        }
        val id = when {
            tvdb != null -> "tvdb_id" to tvdb.toString()
            tmdb != null -> "tmdb_id" to tmdb.toString()
            imdb != null -> "imdb_id" to imdb
            else -> return emptyList()
        }
        val url = "https://api.theintrodb.org/v4/media".toHttpUrl().newBuilder()
            .addQueryParameter(id.first, id.second).addQueryParameter("duration_ms", lookup.durationMs.toString())
        if (lookup.isEpisode) url.addQueryParameter("season", lookup.season.toString()).addQueryParameter("episode", lookup.episode.toString())
        val request = Request.Builder().url(url.build()).apply {
            if (BuildConfig.THEINTRODB_API_KEY.isNotBlank()) header("Authorization", "Bearer ${BuildConfig.THEINTRODB_API_KEY}")
        }.build()
        android.util.Log.d("SkipSegments", "Query TheIntroDB ${id.first}=${id.second}")
        val primary = getBody(request)?.let { parseTheIntroDb(it, lookup.durationMs) }.orEmpty()
        android.util.Log.d("SkipSegments", "TheIntroDB segments=${primary.size}")
        if (primary.isNotEmpty() || imdb == null) return primary
        val fallback = "https://api.introdb.app/segments".toHttpUrl().newBuilder().addQueryParameter("imdb_id", imdb)
        if (lookup.isEpisode) fallback.addQueryParameter("season", lookup.season.toString()).addQueryParameter("episode", lookup.episode.toString())
        else fallback.addQueryParameter("is_movie", "true")
        android.util.Log.d("SkipSegments", "Query IntroDB imdb_id=$imdb")
        return getBody(Request.Builder().url(fallback.build()).build())?.let { parseIntroDb(it, lookup.durationMs) }.orEmpty().also {
            android.util.Log.d("SkipSegments", "IntroDB segments=${it.size}")
        }
    }

    private suspend fun findMalId(title: String): Int? {
        animeIds[title]?.let { return it }
        // Do not wait behind another lookup: this request has a strict playback budget.
        if (!animeLock.tryLock()) return null
        try {
            animeIds[title]?.let { return it }
            val now = android.os.SystemClock.elapsedRealtime()
            if (!canStartAniListRequest(lastAnimeRequestMs, now)) return null
            lastAnimeRequestMs = now
            val query = JSONObject().put("query", "query (\$title: String) { Media(search: \$title, type: ANIME) { idMal } }")
                .put("variables", JSONObject().put("title", title)).toString()
            val request = Request.Builder().url("https://graphql.anilist.co")
                .post(query.toRequestBody("application/json".toMediaType())).build()
            val id = getBody(request)?.let { JSONObject(it).optJSONObject("data")?.optJSONObject("Media")?.optInt("idMal", 0) }
            return id?.takeIf { it > 0 }?.also { animeIds[title] = it }
        } finally {
            animeLock.unlock()
        }
    }

    private suspend fun searchTmdb(title: String, year: String?, episode: Boolean): Long? {
        val type = if (episode) "tv" else "movie"
        val url = "https://api.themoviedb.org/3/search/$type".toHttpUrl().newBuilder()
            .addQueryParameter("api_key", BuildConfig.TMDB_API_KEY).addQueryParameter("query", title).build()
        val results = getBody(Request.Builder().url(url).build())?.let { JSONObject(it).optJSONArray("results") } ?: return null
        return selectTmdbMatch(results, title, year, episode)
    }

    private suspend fun externalIds(tmdb: Long, episode: Boolean): JSONObject? {
        val type = if (episode) "tv" else "movie"
        val url = "https://api.themoviedb.org/3/$type/$tmdb/external_ids".toHttpUrl().newBuilder()
            .addQueryParameter("api_key", BuildConfig.TMDB_API_KEY).build()
        return getBody(Request.Builder().url(url).build())?.let(::JSONObject)
    }

    private data class HttpResult(val status: Int, val body: String?)

    private suspend fun getBody(request: Request): String? =
        getResponse(request)?.takeIf { it.status in 200..299 }?.body

    private suspend fun getResponse(request: Request): HttpResult? = suspendCancellableCoroutine { continuation ->
        val call = client.newCall(request)
        continuation.invokeOnCancellation { call.cancel() }
        call.enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) { if (continuation.isActive) continuation.resumeWithException(e) }
            override fun onResponse(call: Call, response: Response) {
                response.use {
                    try {
                        if (!it.isSuccessful && it.code != 404) throw IOException("HTTP failure")
                        val body = if (it.isSuccessful && (it.body?.contentLength() ?: 0L) <= 2_000_000L) it.body?.string() else null
                        if (it.isSuccessful && body == null) throw IOException("Missing response body")
                        if (continuation.isActive) continuation.resume(HttpResult(it.code, body))
                    } catch (e: IOException) {
                        if (continuation.isActive) continuation.resumeWithException(e)
                    }
                }
            }
        })
    }
}
