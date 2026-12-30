package com.cinelab.ui.screens.explore

import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.cinelab.ui.components.PosterItem
import com.lagradost.cloudstream3.BuildConfig
import kotlinx.coroutines.launch

internal data class ExploreSection(val label: String, val path: String, val type: String, val genre: Int? = null)
internal data class ExploreRow(val items: List<PosterItem> = emptyList(), val page: Int = 0,
    val totalPages: Int = 1, val loading: Boolean = false, val failed: Boolean = false)

internal class ExploreViewModel : ViewModel() {
    val available = exploreAvailable(BuildConfig.TMDB_API_KEY)
    val sections = listOf(
        ExploreSection("Trending Today", "trending/all/day", "all"),
        ExploreSection("Popular Movies", "movie/popular", "movie"),
        ExploreSection("Top Rated Movies", "movie/top_rated", "movie"),
        ExploreSection("Now Playing", "movie/now_playing", "movie"),
        ExploreSection("Upcoming", "movie/upcoming", "movie"),
        ExploreSection("Popular TV", "tv/popular", "tv"),
        ExploreSection("Top Rated TV", "tv/top_rated", "tv"))
    val rows = mutableStateMapOf<ExploreSection, ExploreRow>()
    var genres by mutableStateOf<List<ExploreGenre>>(emptyList())
        private set
    var selected by mutableStateOf<ExploreGenre?>(null)
        private set
    init {
        if (available) {
            sections.forEach(::loadMore)
            listOf("movie", "tv").forEach { type -> viewModelScope.launch {
                val body = TmdbExploreRepository.fetch("genre/$type/list")
                val list = body?.let { runCatching { parseExploreGenres(it, type) }.getOrNull() }.orEmpty()
                genres = genres + list
            } }
        }
    }
    fun select(genre: ExploreGenre?) {
        selected = genre
        if (genre != null) {
            val section = genreSection(genre)
            if (rows[section] == null) loadMore(section)
        }
    }
    fun genreSection(genre: ExploreGenre) = ExploreSection(genre.name, "discover/${genre.type}", genre.type, genre.id)
    fun loadMore(section: ExploreSection) {
        val old = rows[section] ?: ExploreRow()
        if (old.loading || old.page >= old.totalPages || old.page >= 500) return
        rows[section] = old.copy(loading = true, failed = false)
        viewModelScope.launch {
            val next = old.page + 1
            val body = TmdbExploreRepository.fetch(section.path, section.genre, next)
            val parsed = body?.let { runCatching { parseExplorePage(it, section.type) }.getOrNull() }
                ?.takeIf { it.page == next }
            rows[section] = if (parsed == null) old.copy(loading = false, failed = true)
                else ExploreRow(appendExplorePage(old.items, parsed), parsed.page, parsed.totalPages)
        }
    }
}
