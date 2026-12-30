package com.cinelab.ui.screens.explore

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.components.*
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.LocalCinelabColors

internal const val EXPLORE_SEARCH_QUERY = "explore_search_query"

@Composable
fun ExploreScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val model: ExploreViewModel = androidx.lifecycle.viewmodel.compose.viewModel()
    fun openSearch(title: String? = null) {
        navController.navigate(CinelabDestination.Search.route) { launchSingleTop = true }
        if (title != null) navController.currentBackStackEntry?.savedStateHandle?.set(EXPLORE_SEARCH_QUERY, title)
    }
    val displayed = model.selected?.let { listOf(model.genreSection(it)) } ?: model.sections
    LazyColumn(Modifier.fillMaxSize().background(colors.background).padding(horizontal = 16.dp),
        state = rememberLazyListState(), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        item { Spacer(Modifier.height(1.dp)); Text("Explore", fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = colors.text) }
        if (!model.available) {
            item { EmptyState(title = "Explore unavailable", description = "Browse titles using Search.", ctaText = "Go to Search", onCta = { openSearch() }) }
        } else {
            if (model.genres.isNotEmpty()) item {
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(label = "All", selected = model.selected == null, onClick = { model.select(null) })
                    model.genres.forEach { genre -> FilterChip(label = "${genre.name} · ${if (genre.type == "movie") "Movie" else "TV"}", selected = model.selected == genre, onClick = { model.select(genre) }) }
                }
            }
            items(displayed, key = { "${it.path}:${it.genre}" }) { section ->
                val row = model.rows[section] ?: ExploreRow()
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(section.label, color = colors.text, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    LazyRow(state = rememberLazyListState(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        items(row.items, key = { it.id }) { title ->
                            PosterCard(title = title.title, posterUrl = title.posterUrl, typeLabel = title.typeLabel,
                                modifier = Modifier.width(128.dp), onClick = { openSearch(title.title) })
                        }
                        if (row.loading) item { val shimmer = rememberShimmerPhase(); PosterSkeleton(shimmer, Modifier.width(128.dp)) }
                        if (!row.loading && (row.failed || row.page < row.totalPages)) item {
                            TextButton(onClick = { model.loadMore(section) }, modifier = Modifier.height(120.dp)) {
                                Text(if (row.failed) "Retry" else "Load more", color = colors.accent)
                            }
                        }
                    }
                    if (!row.loading && row.items.isEmpty()) Text(if (row.failed) "Could not load this section." else "No titles found.", color = colors.textMuted)
                }
            }
        }
    }
}
