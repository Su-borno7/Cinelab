package com.cinelab.ui.player

import com.cinelab.ui.screens.detail.DetailData
import com.cinelab.ui.sources.normalizeSearchTitle
import com.lagradost.cloudstream3.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume

internal data class SkipLookup(val detail: DetailData, val isEpisode: Boolean, val season: Int?, val episode: Int?, val durationMs: Long)

/** Best effort only; no result or network failure must ever block playback. */
internal object SkipSegmentsRepository {
    private val client = OkHttpClient.Builder().callTimeout(2, TimeUnit.SECONDS).build()
    private val cache = ConcurrentHashMap<SkipLookup, List<SkipSegment>>()
    private val animeIds = ConcurrentHashMap<String, Int>()
    private val animeLock = Mutex()
    private var lastAnimeRequestMs = 0L

    suspend fun get(lookup: SkipLookup): List<SkipSegment> {
        if (lookup.durationMs <= 0 || (lookup.isEpisode && (lookup.season == null || lookup.episode == null))) return emptyList()
        cache[lookup]?.let { return it }
        return try {
            withContext(Dispatchers.IO) {
                withTimeoutOrNull(2_000L) { fetch(lookup) }?.also {
                    if (cache.size > 200) cache.clear()
                    cache[lookup] = it
                } ?: emptyList()
            }
        } catch (e: CancellationException) { throw e } catch (_: Exception) { emptyList() }
    }

    private suspend fun fetch(lookup: SkipLookup): List<SkipSegment> {
        val detail = lookup.detail
        val anime = detail.typeLabel?.contains("anime", ignoreCase = true) == true ||
            detail.typeLabel?.equals("OVA", ignoreCase = true) == true
        if (anime && lookup.isEpisode) {
            val malId = detail.malId?.toIntOrNull() ?: findMalId(detail.title) ?: return emptyList()
            if (malId <= 0 || lookup.episode == null || lookup.episode <= 0) return emptyList()
            val url = "https://api.aniskip.com/v2/skip-times/$malId/${lookup.episode}".toHttpUrl().newBuilder()
                .addQueryParameter("types", "op").addQueryParameter("types", "ed")
                .addQueryParameter("types", "recap").addQueryParameter("types", "mixed-op")
                .addQueryParameter("types", "mixed-ed").addQueryParameter("episodeLength", (lookup.durationMs / 1000).toString()).build()
            val response = getResponse(Request.Builder().url(url).build()) ?: return emptyList()
            return parseAniSkipHttpResponse(response.status, response.body, lookup.durationMs)
        }
        var tmdb = detail.tmdbId?.toLongOrNull()?.takeIf { it > 0 }
        var imdb = detail.imdbId?.takeIf { it.matches(Regex("tt[0-9]+")) }
        var tvdb = detail.tvdbId?.toLongOrNull()?.takeIf { it > 0 }
        if (tmdb == null && imdb == null && tvdb == null && BuildConfig.TMDB_API_KEY.isNotBlank()) {
            tmdb = searchTmdb(detail.title, lookup.isEpisode)
        }
        if (tmdb != null && imdb == null && BuildConfig.TMDB_API_KEY.isNotBlank()) {
            val ids = externalIds(tmdb, lookup.isEpisode)
            imdb = ids?.optString("imdb_id")?.takeIf { it.matches(Regex("tt[0-9]+")) }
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
        val primary = getBody(request)?.let { parseTheIntroDb(it, lookup.durationMs) }.orEmpty()
        if (primary.isNotEmpty() || imdb == null) return primary
        val fallback = "https://api.introdb.app/segments".toHttpUrl().newBuilder().addQueryParameter("imdb_id", imdb)
        if (lookup.isEpisode) fallback.addQueryParameter("season", lookup.season.toString()).addQueryParameter("episode", lookup.episode.toString())
        else fallback.addQueryParameter("is_movie", "true")
        return getBody(Request.Builder().url(fallback.build()).build())?.let { parseIntroDb(it, lookup.durationMs) }.orEmpty()
    }

    private suspend fun findMalId(title: String): Int? = animeLock.withLock {
        animeIds[title]?.let { return@withLock it }
        val wait = if (lastAnimeRequestMs == 0L) 0L else 2_100L - (android.os.SystemClock.elapsedRealtime() - lastAnimeRequestMs)
        if (wait > 0) delay(wait)
        lastAnimeRequestMs = android.os.SystemClock.elapsedRealtime()
        val query = JSONObject().put("query", "query (\$title: String) { Media(search: \$title, type: ANIME) { idMal } }")
            .put("variables", JSONObject().put("title", title)).toString()
        val request = Request.Builder().url("https://graphql.anilist.co")
            .post(query.toRequestBody("application/json".toMediaType())).build()
        val id = getBody(request)?.let { JSONObject(it).optJSONObject("data")?.optJSONObject("Media")?.optInt("idMal", 0) }
        id?.takeIf { it > 0 }?.also { animeIds[title] = it }
    }

    private suspend fun searchTmdb(title: String, episode: Boolean): Long? {
        val type = if (episode) "tv" else "movie"
        val url = "https://api.themoviedb.org/3/search/$type".toHttpUrl().newBuilder()
            .addQueryParameter("api_key", BuildConfig.TMDB_API_KEY).addQueryParameter("query", title).build()
        val results = getBody(Request.Builder().url(url).build())?.let { JSONObject(it).optJSONArray("results") } ?: return null
        val matching = (0 until results.length()).mapNotNull { results.optJSONObject(it) }.filter {
            normalizeSearchTitle(it.optString(if (episode) "name" else "title")) == normalizeSearchTitle(title)
        }
        return matching.singleOrNull()?.optLong("id", 0)?.takeIf { it > 0 }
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
            override fun onFailure(call: Call, e: IOException) { if (continuation.isActive) continuation.resume(null) }
            override fun onResponse(call: Call, response: Response) {
                response.use {
                    val body = try {
                        if (it.isSuccessful && (it.body?.contentLength() ?: 0L) <= 2_000_000L) it.body?.string() else null
                    } catch (_: IOException) { null }
                    if (continuation.isActive) continuation.resume(HttpResult(it.code, body))
                }
            }
        })
    }
}
