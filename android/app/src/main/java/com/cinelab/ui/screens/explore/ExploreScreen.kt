package com.cinelab.ui.screens.explore

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.components.*
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.LocalCinelabColors
import com.lagradost.cloudstream3.BuildConfig
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

internal const val EXPLORE_SEARCH_QUERY = "explore_search_query"

@Composable
fun ExploreScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val available = remember { exploreAvailable(BuildConfig.TMDB_API_KEY) }
    var rows by remember { mutableStateOf<List<Pair<String, List<PosterItem>>>>(emptyList()) }
    var genres by remember { mutableStateOf<List<ExploreGenre>>(emptyList()) }
    var selected by remember { mutableStateOf<ExploreGenre?>(null) }
    var genreItems by remember { mutableStateOf<List<PosterItem>>(emptyList()) }
    var loading by remember { mutableStateOf(available) }
    var genreLoading by remember { mutableStateOf(false) }
    fun openSearch(title: String? = null) {
        navController.navigate(CinelabDestination.Search.route) { launchSingleTop = true }
        if (title != null) navController.currentBackStackEntry?.savedStateHandle?.set(EXPLORE_SEARCH_QUERY, title)
    }
    LaunchedEffect(available) {
        if (!available) return@LaunchedEffect
        val specs = listOf(Triple("Trending Today", "trending/all/day", "all"), Triple("Popular Movies", "movie/popular", "movie"),
            Triple("Popular TV", "tv/popular", "tv"), Triple("Top Rated Movies", "movie/top_rated", "movie"), Triple("Top Rated TV", "tv/top_rated", "tv"))
        coroutineScope {
            val titles = specs.map { (label, path, type) -> async {
                label to (TmdbExploreRepository.fetch(path)?.let { runCatching { parseExploreTitles(it, type) }.getOrNull() } ?: emptyList())
            } }
            val genreJobs = listOf("movie", "tv").map { type -> async {
                TmdbExploreRepository.fetch("genre/$type/list")?.let { runCatching { parseExploreGenres(it, type) }.getOrNull() }.orEmpty()
            } }
            rows = titles.map { it.await() }.filter { it.second.isNotEmpty() }
            genres = genreJobs.flatMap { it.await() }
        }
        loading = false
    }
    LaunchedEffect(selected) {
        val genre = selected ?: return@LaunchedEffect
        genreLoading = true
        genreItems = TmdbExploreRepository.fetch("discover/${genre.type}", genre.id)?.let {
            runCatching { parseExploreTitles(it, genre.type) }.getOrNull()
        }.orEmpty()
        genreLoading = false
    }
    LazyColumn(Modifier.fillMaxSize().background(colors.background).padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        item { Spacer(Modifier.height(1.dp)); Text("Explore", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = colors.text) }
        if (!available || (!loading && rows.isEmpty())) {
            item { EmptyState(title = if (!available) "Explore unavailable" else "Could not load Explore", description = "Browse titles using Search.", ctaText = "Go to Search", onCta = { openSearch() }) }
        } else if (loading) {
            item { val shimmer = rememberShimmerPhase(); Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { repeat(3) { PosterSkeleton(shimmer, Modifier.width(128.dp)) } } }
        } else {
            if (genres.isNotEmpty()) item {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(label = "All", selected = selected == null, onClick = { selected = null })
                    genres.forEach { genre -> FilterChip(label = "${genre.name} · ${if (genre.type == "movie") "Movie" else "TV"}", selected = selected == genre, onClick = { selected = genre }) }
                }
            }
            val displayed = if (selected == null) rows else listOf((selected?.name ?: "Genre") to genreItems)
            if (genreLoading && selected != null) item { val shimmer = rememberShimmerPhase(); PosterSkeleton(shimmer, Modifier.width(128.dp)) }
            else items(displayed) { (label, titles) ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(label, color = colors.text, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    if (titles.isEmpty()) Text("No titles found.", color = colors.textMuted)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        items(titles, key = { it.id }) { title ->
                            PosterCard(title = title.title, posterUrl = title.posterUrl, typeLabel = title.typeLabel,
                                modifier = Modifier.width(128.dp), onClick = { openSearch(title.title) })
                        }
                    }
                }
            }
        }
    }
}
