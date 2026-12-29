package com.cinelab.ui.screens.explore

import com.cinelab.ui.components.PosterItem
import com.lagradost.cloudstream3.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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
internal object TmdbExploreRepository {
    private val client = OkHttpClient.Builder().callTimeout(5, TimeUnit.SECONDS).build()
    private val cache = ConcurrentHashMap<String, String>()
    suspend fun fetch(path: String, genre: Int? = null): String? = withContext(Dispatchers.IO) {
        if (!exploreAvailable(BuildConfig.TMDB_API_KEY)) return@withContext null
        val cacheKey = "$path:$genre"
        cache[cacheKey]?.let { return@withContext it }
        try {
            val url = "https://api.themoviedb.org/3/$path".toHttpUrl().newBuilder()
                .addQueryParameter("api_key", BuildConfig.TMDB_API_KEY)
            if (genre != null) url.addQueryParameter("with_genres", genre.toString())
            client.newCall(Request.Builder().url(url.build()).build()).execute().use { response ->
                if (!response.isSuccessful) return@withContext null
                val body = response.body?.string() ?: return@withContext null
                if (cache.size > 100) cache.clear()
                cache[cacheKey] = body
                body
            }
        } catch (_: Exception) { null }
    }
}
