package com.cinelab.ui.screens.explore

import com.cinelab.ui.components.PosterItem
import com.lagradost.cloudstream3.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.suspendCancellableCoroutine
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Response
import java.io.IOException
import kotlin.coroutines.resume
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

internal data class ExploreGenre(val id: Int, val name: String, val type: String)
internal fun exploreAvailable(key: String) = key.isNotBlank()
internal fun parseExploreTitles(body: String, defaultType: String): List<PosterItem> {
    val results = JSONObject(body).optJSONArray("results") ?: return emptyList()
    return (0 until results.length()).mapNotNull { i ->
        val item = results.optJSONObject(i) ?: return@mapNotNull null
        val type = item.optString("media_type").takeIf { it == "movie" || it == "tv" } ?: defaultType
        if (type != "movie" && type != "tv") return@mapNotNull null
        val id = item.optLong("id").takeIf { it > 0 } ?: return@mapNotNull null
        val title = item.optString(if (type == "movie") "title" else "name").takeIf { it.isNotBlank() } ?: return@mapNotNull null
        val poster = item.optString("poster_path").takeIf { it.isNotBlank() && it != "null" }
        val date = item.optString(if (type == "movie") "release_date" else "first_air_date")
        PosterItem(id = "$type-$id", title = title, posterUrl = poster?.let { "https://image.tmdb.org/t/p/w342$it" },
            typeLabel = if (type == "movie") "Movie" else "Series", year = date.take(4).takeIf { it.length == 4 && it.all(Char::isDigit) })
    }
}
internal fun parseExploreGenres(body: String, type: String): List<ExploreGenre> {
    val genres = JSONObject(body).optJSONArray("genres") ?: return emptyList()
    return (0 until genres.length()).mapNotNull { i ->
        val item = genres.optJSONObject(i) ?: return@mapNotNull null
        val id = item.optInt("id").takeIf { it > 0 } ?: return@mapNotNull null
        val name = item.optString("name").takeIf(String::isNotBlank) ?: return@mapNotNull null
        ExploreGenre(id, name, type)
    }
}
internal data class ExplorePage(val items: List<PosterItem>, val page: Int, val totalPages: Int)
internal fun parseExplorePage(body: String, type: String): ExplorePage {
    val root = JSONObject(body)
    return ExplorePage(parseExploreTitles(body, type), root.optInt("page", 1).coerceAtLeast(1),
        root.optInt("total_pages", 1).coerceIn(0, 500))
}
internal fun appendExplorePage(existing: List<PosterItem>, page: ExplorePage?): List<PosterItem> =
    if (page == null) existing else (existing + page.items).distinctBy { it.id }

internal object TmdbExploreRepository {
    private data class Entry(val body: String, val expiresAt: Long)
    private val client = OkHttpClient.Builder().callTimeout(5, TimeUnit.SECONDS).build()
    private val cache = ConcurrentHashMap<String, Entry>()
    private const val CACHE_MS = 5 * 60 * 1000L

    suspend fun fetch(path: String, genre: Int? = null, page: Int? = null, query: String? = null): String? {
        if (!exploreAvailable(BuildConfig.TMDB_API_KEY)) return null
        val cacheKey = "$path:$genre:$page:$query"
        cache[cacheKey]?.takeIf { it.expiresAt > android.os.SystemClock.elapsedRealtime() }?.let { return it.body }
        val url = "https://api.themoviedb.org/3/$path".toHttpUrl().newBuilder()
            .addQueryParameter("api_key", BuildConfig.TMDB_API_KEY)
        if (genre != null) url.addQueryParameter("with_genres", genre.toString())
        if (page != null) url.addQueryParameter("page", page.coerceIn(1, 500).toString())
        if (query != null) url.addQueryParameter("query", query)
        val body = suspendCancellableCoroutine<String?> { continuation ->
            val call = client.newCall(Request.Builder().url(url.build()).build())
            continuation.invokeOnCancellation { call.cancel() }
            call.enqueue(object : Callback {
                override fun onFailure(call: Call, e: IOException) { if (continuation.isActive) continuation.resume(null) }
                override fun onResponse(call: Call, response: Response) {
                    response.use {
                        val text = try { if (it.isSuccessful) it.body?.string() else null } catch (_: IOException) { null }
                        if (continuation.isActive) continuation.resume(text)
                    }
                }
            })
        }
        if (body != null) {
            if (cache.size > 200) cache.clear()
            cache[cacheKey] = Entry(body, android.os.SystemClock.elapsedRealtime() + CACHE_MS)
        }
        return body
    }
}
