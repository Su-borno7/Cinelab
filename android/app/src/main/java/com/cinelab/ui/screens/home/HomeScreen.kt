package com.cinelab.ui.screens.home

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.*
import com.cinelab.ui.navigation.CinelabDestination
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

@Composable
fun HomeScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var heroItems by remember { mutableStateOf<List<HeroItem>>(emptyList()) }
    var homeRows by remember { mutableStateOf<List<HomeRow>>(emptyList()) }
    var isLoading by remember { mutableStateOf(true) }
    var selectedTypeIndex by remember { mutableIntStateOf(0) }

    // Load content from bridge — wait for plugins to be initialized first,
    // then load content from all providers in parallel.
    var loadKey by remember { mutableIntStateOf(0) }
    LaunchedEffect(loadKey) {
        isLoading = true
        try {
            // Wait for plugins to be initialized (up to 60 seconds)
            android.util.Log.d("HomeScreen", "Waiting for plugins to initialize...")
            kotlinx.coroutines.withTimeoutOrNull(60_000L) {
                com.cinelab.ui.CinelabActivity.pluginsInitialized.first { it }
            }
            android.util.Log.d("HomeScreen", "Plugins initialized, loading home content...")
            
            val (rows, heroes) = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                CinelabBridge.loadHomeContent(context)
            }
            android.util.Log.d("HomeScreen", "Loaded ${rows.size} rows, ${heroes.size} heroes")
            homeRows = rows
            heroItems = heroes
        } catch (e: Exception) {
            android.util.Log.w("HomeScreen", "Failed to load home: ${e.message}")
            e.printStackTrace()
        } finally {
            isLoading = false
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
        contentPadding = PaddingValues(bottom = 24.dp),
    ) {
        // Hero banner
        if (heroItems.isNotEmpty()) {
            item(key = "hero") {
                HeroBanner(
                    items = heroItems,
                    onPlay = { item ->
                        scope.launch(Dispatchers.IO) {
                            val videoUrl = CinelabBridge.extractVideoUrl(
                                item.providerName ?: "",
                                item.providerUrl ?: ""
                            )
                            if (videoUrl != null) {
                                withContext(Dispatchers.Main) {
                                    navController.navigate(CinelabDestination.Player.createRoute(videoUrl))
                                }
                            } else {
                                withContext(Dispatchers.Main) {
                                    CinelabBridge.playTitle(context, item.providerName ?: "", item.providerUrl ?: "")
                                }
                            }
                        }
                    },
                    onInfo = { item ->
                        navController.navigate(
                            CinelabDestination.Detail.createRoute(
                                providerName = item.providerName ?: "",
                                providerUrl = item.providerUrl ?: ""
                            )
                        )
                    },
                )
            }
        }

        // Type filter bar
        if (homeRows.isNotEmpty()) {
            item(key = "type-filter") {
                HomeTypeFilter(
                    selectedIndex = selectedTypeIndex,
                    onSelected = { selectedTypeIndex = it },
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
        }

        // Provider home rows (filtered by type if selected)
        // Filter labels shown to user → TvType-derived values to match against
        val typeFilterMap = mapOf(
            "All" to null,
            "Movies" to setOf("movie"),
            "Series" to setOf("tvseries", "series"),
            "Anime" to setOf("anime"),
            "Live TV" to setOf("live", "livestream"),
        )
        val typeLabels = typeFilterMap.keys.toList()
        val selectedLabel = typeLabels.getOrNull(selectedTypeIndex) ?: "All"
        val matchTypes = typeFilterMap[selectedLabel]
        val filteredRows = if (matchTypes == null) {
            homeRows
        } else {
            homeRows.mapNotNull { row ->
                val filtered = row.items.filter { item ->
                    val label = item.typeLabel?.lowercase() ?: ""
                    matchTypes.any { label.contains(it) }
                }
                if (filtered.isNotEmpty()) row.copy(items = filtered) else null
            }
        }
        items(filteredRows) { row ->
            HomeRowSection(
                row = row,
                onItemClick = { item ->
                    navController.navigate(
                        CinelabDestination.Detail.createRoute(
                            providerName = item.providerName ?: "",
                            providerUrl = item.providerUrl ?: ""
                        )
                    )
                },
            )
        }

        // Loading state
        if (isLoading) {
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

        // Empty state with retry
        if (!isLoading && homeRows.isEmpty() && heroItems.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    title = "No extensions loaded yet",
                    description = if (loadKey > 0)
                        "Extensions may still be loading. Install community extensions to start watching."
                    else
                        "Install a community extension to start watching, then it will appear here.",
                    ctaText = if (CinelabBridge.getPluginCount() == 0) "Browse extensions" else "Retry",
                    onCta = if (CinelabBridge.getPluginCount() == 0) {
                        { navController.navigate(CinelabDestination.Extensions.route) }
                    } else {
                        { loadKey += 100 }  // Force LaunchedEffect to re-run
                    },
                )
            }
        }
    }
}

@Composable
private fun HeroBanner(
    items: List<HeroItem>,
    onPlay: (HeroItem) -> Unit,
    onInfo: (HeroItem) -> Unit,
) {
    val colors = LocalCinelabColors.current
    var currentIndex by remember { mutableIntStateOf(0) }
    val currentItem = items.getOrNull(currentIndex) ?: return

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
        if (currentItem.backdropUrl != null) {
            AsyncImage(
                model = currentItem.backdropUrl,
                contentDescription = currentItem.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }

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

        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(24.dp),
            verticalArrangement = Arrangement.Bottom,
        ) {
            Text(
                text = "FEATURED",
                fontSize = 9.sp,
                fontWeight = FontWeight.ExtraBold,
                color = colors.accent,
                letterSpacing = 3.sp,
            )
            Spacer(Modifier.height(6.dp))

            Text(
                text = currentItem.title,
                fontSize = 26.sp,
                fontWeight = FontWeight.Bold,
                color = Color(0xFFF5F3EE),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                lineHeight = 30.sp,
            )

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
                }
            }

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

            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AccentButton(text = "▶ Play", onClick = { onPlay(currentItem) })
                GhostButton(text = "More info", onClick = { onInfo(currentItem) })
            }
        }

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
