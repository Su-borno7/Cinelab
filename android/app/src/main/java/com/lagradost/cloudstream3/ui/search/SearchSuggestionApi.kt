package com.lagradost.cloudstream3.ui.search

import com.fasterxml.jackson.annotation.JsonProperty
import com.lagradost.cloudstream3.BuildConfig
import com.lagradost.cloudstream3.app
import com.lagradost.cloudstream3.mvvm.logError
import com.lagradost.nicehttp.NiceResponse
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * API for fetching search suggestions from external sources.
 * Uses TheMovieDB API to provide movie/show/anime related suggestions.
 */
object SearchSuggestionApi {
    private const val TMDB_API_URL = "https://api.themoviedb.org/3/search/multi"
    private const val TMDB_TRENDING_URL = "https://api.themoviedb.org/3/trending/all/week"
    // Provided from the build environment: TMDB_API_KEY env var, local.properties "tmdb.key", or a CI secret.
    private val TMDB_API_KEY = BuildConfig.TMDB_API_KEY
    
    @Serializable
    data class TmdbSearchResult(
        @JsonProperty("results") @SerialName("results") val results: List<TmdbSearchItem>?,
    )
    
    @Serializable
    data class TmdbSearchItem(
        @JsonProperty("media_type") @SerialName("media_type") val mediaType: String?,
        @JsonProperty("title") @SerialName("title") val title: String?,
        @JsonProperty("name") @SerialName("name") val name: String?,
        @JsonProperty("original_title") @SerialName("original_title") val originalTitle: String?,
        @JsonProperty("original_name") @SerialName("original_name") val originalName: String?,
    )
    
    /**
     * Fetches search suggestions from TheMovieDB multi search API.
     * Returns suggestions for movies, TV series, and anime.
     * 
     * @param query The search query to get suggestions for
     * @return List of suggestion strings, empty list on failure
     */
    suspend fun getSuggestions(query: String): List<String> {
        if (query.isBlank() || query.length < 2 || TMDB_API_KEY.isBlank()) return emptyList()
        
        return try {
            val response = app.get(
                TMDB_API_URL,
                params = mapOf(
                    "api_key" to TMDB_API_KEY,
                    "query" to query,
                    "language" to "en-US"
                ),
                cacheTime = 60 * 24  // Cache for 1 day (cacheUnit default is Minutes)
            )
            
            parseSuggestions(response)
        } catch (e: Exception) {
            logError(e)
            emptyList()
        }
    }
    
    @Volatile
    private var trendingCache: List<String>? = null

    @Volatile
    private var trendingCachedAt: Long = 0L

    private const val TRENDING_TTL_MS = 12L * 60 * 60 * 1000

    /**
     * Fetches this week's trending movies/TV shows — used to seed "Trending" chips
     * on the search screen when the query box is empty. Memoized in-memory for 12h
     * so re-opening the search screen doesn't fire another API call every time.
     */
    suspend fun getTrending(): List<String> {
        if (TMDB_API_KEY.isBlank()) return emptyList()
        trendingCache?.let { cached ->
            if (System.currentTimeMillis() - trendingCachedAt < TRENDING_TTL_MS) return cached
        }
        return try {
            val response = app.get(
                TMDB_TRENDING_URL,
                params = mapOf(
                    "api_key" to TMDB_API_KEY,
                    "language" to "en-US"
                ),
                cacheTime = 24 * 60  // 1 day
            )
            val parsed = response.parsed<TmdbSearchResult>()
            val trending = parsed.results
                ?.mapNotNull { it.title ?: it.name }
                ?.distinct()
                ?.take(8)
                ?: emptyList()
            if (trending.isNotEmpty()) {
                trendingCache = trending
                trendingCachedAt = System.currentTimeMillis()
            }
            trending
        } catch (e: Exception) {
            logError(e)
            emptyList()
        }
    }

    /**
     * Parses the TMDB search response and extracts movie/TV show titles.
     * Filters to only include movies, TV shows, and anime.
     */
    private suspend fun parseSuggestions(response: NiceResponse): List<String> {
        return try {
            val parsed = response.parsed<TmdbSearchResult>()
            parsed.results
                ?.filter { it.mediaType == "movie" || it.mediaType == "tv" }
                ?.mapNotNull { it.title ?: it.name }
                ?.distinct()
                ?.take(10)
                ?: emptyList()
        } catch (e: Exception) {
            logError(e)
            emptyList()
        }
    }
}
