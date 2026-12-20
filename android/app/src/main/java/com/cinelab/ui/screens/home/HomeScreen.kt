package com.cinelab.ui.screens.home

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.cinelab.ui.components.*
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors

/**
 * Home screen matching the desktop's #screen-home:
 * - Hero banner with auto-rotating featured titles
 * - Continue watching rail
 * - Type filter bar (All / Movies / Series / Anime / Live TV)
 * - TMDB Discover grid
 * - Provider home rows (horizontal poster scrollers)
 */
@Composable
fun HomeScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val viewModel = remember { HomeViewModel() }
    val state by viewModel.state.collectAsState()

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
        contentPadding = PaddingValues(bottom = 24.dp),
    ) {
        // Hero banner
        if (state.heroItems.isNotEmpty()) {
            item(key = "hero") {
                HeroBanner(
                    items = state.heroItems,
                    onPlay = { item ->
                        navController.navigate(
                            CinelabDestination.Detail.createRoute(
                                item.providerName ?: "",
                                item.providerUrl ?: ""
                            )
                        )
                    },
                    onInfo = { item ->
                        navController.navigate(
                            CinelabDestination.Detail.createRoute(
                                item.providerName ?: "",
                                item.providerUrl ?: ""
                            )
                        )
                    },
                )
            }
        }

        // Continue watching
        if (state.continueWatching.isNotEmpty()) {
            item(key = "continue-header") {
                SectionHeader(
                    title = "Continue Watching",
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
            item(key = "continue") {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(state.continueWatching) { item ->
                        ContinueWatchingCard(
                            item = item,
                            onClick = {
                                navController.navigate(
                                    CinelabDestination.Detail.createRoute(
                                        item.providerName ?: "",
                                        item.providerUrl ?: ""
                                    )
                                )
                            },
                            onRemove = { viewModel.removeContinueWatching(item) },
                        )
                    }
                }
            }
        }

        // Type filter bar
        if (state.homeRows.isNotEmpty()) {
            item(key = "type-filter") {
                HomeTypeFilter(
                    selectedIndex = state.selectedTypeIndex,
                    onSelected = { viewModel.selectType(it) },
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
        }

        // Provider home rows
        items(state.homeRows) { row ->
            HomeRowSection(
                row = row,
                onItemClick = { item ->
                    navController.navigate(
                        CinelabDestination.Detail.createRoute(
                            item.providerName ?: "",
                            item.providerUrl ?: ""
                        )
                    )
                },
            )
        }

        // Loading state
        if (state.isLoading) {
            item(key = "loading") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(32.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CinelabSpinner()
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = "Loading content from extensions…",
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }
            }
        }

        // Empty state
        if (!state.isLoading && state.homeRows.isEmpty() && state.heroItems.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    title = "No extensions loaded yet",
                    description = "Install a community extension to start watching, then it will appear here.",
                    ctaText = "Browse extensions",
                    onCta = { navController.navigate(CinelabDestination.Extensions.route) },
                )
            }
        }
    }
}

/**
 * Hero banner matching the desktop's .hero — editorial "featured" banner
 * with backdrop, title, meta, plot, and action buttons.
 */
@Composable
private fun HeroBanner(
    items: List<HeroItem>,
    onPlay: (HeroItem) -> Unit,
    onInfo: (HeroItem) -> Unit,
) {
    val colors = LocalCinelabColors.current
    var currentIndex by remember { mutableIntStateOf(0) }
    val currentItem = items.getOrNull(currentIndex) ?: return

    // Auto-rotate every 7 seconds
    LaunchedEffect(currentIndex) {
        if (items.size > 1) {
            kotlinx.coroutines.delay(7000)
            currentIndex = (currentIndex + 1) % items.size
        }
    }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(264.dp)
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .clip(RoundedCornerShape(CinelabThemeDefaults.cornerRadius))
            .background(colors.surface)
            .border(1.dp, colors.borderSoft, RoundedCornerShape(CinelabThemeDefaults.cornerRadius)),
    ) {
        // Backdrop image
        if (currentItem.backdropUrl != null) {
            AsyncImage(
                model = currentItem.backdropUrl,
                contentDescription = currentItem.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }

        // Gradient overlays (matching desktop CSS)
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.horizontalGradient(
                        colors = listOf(
                            colors.background.copy(alpha = 0.92f),
                            colors.background.copy(alpha = 0.58f),
                            Color.Transparent,
                        ),
                        startX = 0f,
                        endX = 1000f,
                    )
                )
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(Color.Transparent, colors.background),
                        startY = 200f,
                    )
                )
        )

        // Content
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(24.dp),
            verticalArrangement = Arrangement.Bottom,
        ) {
            // Kicker
            Text(
                text = "FEATURED",
                fontSize = 9.sp,
                fontWeight = FontWeight.ExtraBold,
                color = colors.accent,
                letterSpacing = 3.sp,
            )
            Spacer(Modifier.height(6.dp))

            // Title
            Text(
                text = currentItem.title,
                fontSize = 26.sp,
                fontWeight = FontWeight.Bold,
                color = Color(0xFFF5F3EE),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                lineHeight = 30.sp,
            )

            // Meta row
            if (currentItem.year != null || currentItem.rating != null) {
                Spacer(Modifier.height(6.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (currentItem.year != null) {
                        Text(currentItem.year, fontSize = 11.sp, color = Color(0xFFC7C7C7), fontWeight = FontWeight.SemiBold)
                    }
                    if (currentItem.year != null && currentItem.rating != null) {
                        Box(
                            modifier = Modifier
                                .padding(horizontal = 6.dp)
                                .size(3.dp)
                                .clip(RoundedCornerShape(99.dp))
                                .background(Color(0xFF7E7E7E))
                        )
                    }
                    if (currentItem.rating != null) {
                        Text(currentItem.rating, fontSize = 11.sp, color = Color(0xFFC7C7C7), fontWeight = FontWeight.SemiBold)
                    }
                    if (currentItem.typeLabel != null) {
                        Box(
                            modifier = Modifier
                                .padding(horizontal = 6.dp)
                                .size(3.dp)
                                .clip(RoundedCornerShape(99.dp))
                                .background(Color(0xFF7E7E7E))
                        )
                        Text(currentItem.typeLabel, fontSize = 11.sp, color = Color(0xFFC7C7C7), fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            // Plot
            if (currentItem.plot != null) {
                Spacer(Modifier.height(6.dp))
                Text(
                    text = currentItem.plot,
                    fontSize = 12.sp,
                    color = Color(0xFFB9B9B9),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    lineHeight = 18.sp,
                )
            }

            // Actions
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AccentButton(
                    text = "▶ Play",
                    onClick = { onPlay(currentItem) },
                )
                GhostButton(
                    text = "More info",
                    onClick = { onInfo(currentItem) },
                )
            }
        }

        // Carousel dots
        if (items.size > 1) {
            Row(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(16.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                items.forEachIndexed { index, _ ->
                    Box(
                        modifier = Modifier
                            .size(if (index == currentIndex) 16.dp else 7.dp, 7.dp)
                            .clip(RoundedCornerShape(99.dp))
                            .background(
                                if (index == currentIndex) colors.accent
                                else Color.White.copy(alpha = 0.38f)
                            )
                            .clickable { currentIndex = index }
                    )
                }
            }
        }
    }
}

/**
 * Continue watching card — 16:9.5 landscape card matching desktop's .continue-grid
 */
@Composable
private fun ContinueWatchingCard(
    item: PosterItem,
    onClick: () -> Unit,
    onRemove: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(8.dp)

    Box(
        modifier = Modifier
            .width(240.dp)
            .aspectRatio(16f / 9.5f)
            .clip(shape)
            .background(colors.surface2)
            .border(1.dp, colors.borderSoft, shape)
            .clickable(onClick = onClick),
    ) {
        if (item.posterUrl != null) {
            AsyncImage(
                model = item.posterUrl,
                contentDescription = item.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }

        // Gradient overlay
        Box(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xEB080604))))
                .padding(8.dp),
        ) {
            Text(
                text = item.title,
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }

        // Progress strip
        if (item.progressFraction != null && item.progressFraction > 0f) {
            Box(
                modifier = Modifier
                    .align(Alignment.BottomStart)
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(Color(0x29FFFFFF)),
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .fillMaxWidth(item.progressFraction.coerceIn(0f, 1f))
                        .background(colors.accent),
                )
            }
        }

        // Remove button
        Box(
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(6.dp)
                .size(24.dp)
                .clip(RoundedCornerShape(99.dp))
                .background(Color(0xB808080A))
                .border(1.dp, Color(0x59FFFFFF), RoundedCornerShape(99.dp))
                .clickable(onClick = onRemove),
            contentAlignment = Alignment.Center,
        ) {
            Text("×", color = Color.White, fontSize = 16.sp)
        }
    }
}

/**
 * Type filter bar matching desktop's #home-type segmented control.
 */
@Composable
private fun HomeTypeFilter(
    selectedIndex: Int,
    onSelected: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = LocalCinelabColors.current
    val options = listOf("All", "Movies", "Series", "Anime", "Live TV")

    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "Filter",
            fontSize = 9.sp,
            fontWeight = FontWeight.ExtraBold,
            color = colors.textFaint,
            letterSpacing = 2.sp,
        )
        Spacer(Modifier.width(10.dp))
        SegmentedControl(
            options = options,
            selectedIndex = selectedIndex,
            onSelected = onSelected,
        )
    }
}

/**
 * A single provider home row — horizontal scrolling poster wall.
 */
@Composable
private fun HomeRowSection(
    row: HomeRow,
    onItemClick: (PosterItem) -> Unit,
) {
    Column(modifier = Modifier.padding(bottom = 24.dp)) {
        SectionHeader(
            title = row.title,
            providerTag = row.providerName,
            modifier = Modifier.padding(horizontal = 16.dp),
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            items(row.items) { item ->
                PosterCard(
                    title = item.title,
                    posterUrl = item.posterUrl,
                    onClick = { onItemClick(item) },
                    typeLabel = item.typeLabel,
                    progressFraction = item.progressFraction,
                    sourcesCount = item.sourcesCount,
                    subtitle = item.subtitle,
                )
            }
        }
    }
}

// ═══════════ Data models ═══════════

data class HeroItem(
    val title: String,
    val backdropUrl: String?,
    val posterUrl: String?,
    val plot: String?,
    val year: String?,
    val rating: String?,
    val typeLabel: String?,
    val providerName: String?,
    val providerUrl: String?,
)

data class HomeRow(
    val title: String,
    val providerName: String?,
    val items: List<PosterItem>,
)

class HomeViewModel {
    // Placeholder — in production this connects to the bridge/extensions
    val state = kotlinx.coroutines.flow.MutableStateFlow(HomeState())

    fun selectType(index: Int) {
        state.value = state.value.copy(selectedTypeIndex = index)
    }

    fun removeContinueWatching(item: PosterItem) {
        state.value = state.value.copy(
            continueWatching = state.value.continueWatching - item
        )
    }
}

data class HomeState(
    val heroItems: List<HeroItem> = emptyList(),
    val continueWatching: List<PosterItem> = emptyList(),
    val homeRows: List<HomeRow> = emptyList(),
    val selectedTypeIndex: Int = 0,
    val isLoading: Boolean = true,
)
