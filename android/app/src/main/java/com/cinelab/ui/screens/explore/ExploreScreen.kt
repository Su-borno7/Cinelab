package com.cinelab.ui.screens.explore

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.components.*
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors

/**
 * Explore screen matching the desktop's #screen-explore:
 * - TMDB-powered discovery (trending, popular, top rated, now playing, upcoming)
 * - Media type toggle (Movies / Series)
 * - Section selector
 * - Genre / Year / Sort filters
 * - Results grid with "Load more" pagination
 */
@Composable
fun ExploreScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    var mediaType by remember { mutableIntStateOf(0) } // 0 = Movies, 1 = Series
    var section by remember { mutableIntStateOf(0) } // 0 = Trending, 1 = Popular, etc.
    val sections = listOf("Trending", "Popular", "Top rated", "Now playing", "Upcoming")
    val results = remember { mutableStateListOf<PosterItem>() }
    var isLoading by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
            .padding(horizontal = 16.dp),
    ) {
        Spacer(Modifier.height(16.dp))

        // Header
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column {
                Text(
                    text = "Explore",
                    fontSize = 26.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = colors.text,
                    letterSpacing = (-0.3).sp,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "Trending & popular on TMDB — tap any title to find streams",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = colors.textFaint,
                    letterSpacing = 1.6.sp,
                )
            }
            Box(
                modifier = Modifier
                    .border(1.dp, colors.border, RoundedCornerShape(4.dp))
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            ) {
                Text(
                    text = "TMDB",
                    fontSize = 9.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = colors.textFaint,
                    letterSpacing = 2.5.sp,
                )
            }
        }

        Spacer(Modifier.height(16.dp))

        // Media type toggle
        SegmentedControl(
            options = listOf("Movies", "Series"),
            selectedIndex = mediaType,
            onSelected = { mediaType = it },
        )

        Spacer(Modifier.height(12.dp))

        // Section selector
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            sections.forEachIndexed { index, s ->
                val isSelected = index == section
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                        .then(
                            if (isSelected) Modifier.background(colors.accent)
                            else Modifier
                                .background(colors.surface2)
                                .border(1.dp, colors.borderSoft, RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                        )
                        .clickable { section = index }
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                ) {
                    Text(
                        text = s,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        color = if (isSelected) colors.accentContrast else colors.textMuted,
                    )
                }
            }
        }

        Spacer(Modifier.height(12.dp))

        // Filters
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Genre dropdown (placeholder)
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Text(
                    text = "All genres",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.textMuted,
                )
            }

            // Year dropdown
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Text(
                    text = "All years",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.textMuted,
                )
            }

            // Sort dropdown
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                    .background(colors.surface2)
                    .border(1.dp, colors.border, RoundedCornerShape(CinelabThemeDefaults.pillRadius))
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            ) {
                Text(
                    text = "Popularity",
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.textMuted,
                )
            }
        }

        Spacer(Modifier.height(16.dp))

        // Results grid
        if (isLoading) {
            val shimmer = rememberShimmerPhase()
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 128.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                items(12) { PosterSkeleton(shimmerPhase = shimmer) }
            }
        } else if (results.isEmpty()) {
            EmptyState(
                title = "Add TMDB key to explore",
                description = "Explore pulls trending and popular titles from The Movie Database. Add your free themoviedb.org API key in Settings to unlock Explore.",
                ctaText = "Add key in Settings",
                onCta = { navController.navigate(CinelabDestination.Settings.route) },
            )
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 128.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                items(results) { item ->
                    PosterCard(
                        title = item.title,
                        posterUrl = item.posterUrl,
                        onClick = {
                            navController.navigate(
                                CinelabDestination.Detail.createRoute(
                                    item.providerName ?: "",
                                    item.providerUrl ?: ""
                                )
                            )
                        },
                        subtitle = item.subtitle,
                    )
                }
            }

            // Load more
            Spacer(Modifier.height(24.dp))
            Box(
                modifier = Modifier.fillMaxWidth(),
                contentAlignment = Alignment.Center,
            ) {
                GhostButton(
                    text = "Load more",
                    onClick = { /* Load more results */ },
                )
            }
        }
    }
}
