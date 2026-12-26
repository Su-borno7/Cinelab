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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.*
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.CinelabIcons
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import kotlinx.coroutines.flow.first

@Composable
fun HomeScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    
    // Use ViewModel to persist state across navigation
    val viewModel: HomeViewModel = androidx.lifecycle.viewmodel.compose.viewModel()
    val homeState by viewModel.homeState.collectAsState()

    var selectedTypeIndex by remember { mutableIntStateOf(0) }
    
    // Extract data from state
    val heroItems = when (val state = homeState) {
        is HomeState.Success -> state.heroes
        else -> emptyList()
    }
    val homeRows = when (val state = homeState) {
        is HomeState.Success -> state.rows
        else -> emptyList()
    }
    val isLoading = homeState is HomeState.Loading
    val isRefreshing = (homeState as? HomeState.Success)?.isRefreshing == true

    // Load content on first composition or when plugins initialize
    LaunchedEffect(Unit) {
        // Wait for plugins to be initialized (up to 60 seconds)
        android.util.Log.d("HomeScreen", "Waiting for plugins to initialize...")
        kotlinx.coroutines.withTimeoutOrNull(60_000L) {
            com.cinelab.ui.CinelabActivity.pluginsInitialized.first { it }
        }
        android.util.Log.d("HomeScreen", "Plugins initialized, loading home content...")
        viewModel.loadForProviders(context, com.lagradost.cloudstream3.APIHolder.apis.toList())
        // A late plugin initialization after the timeout must also refresh Home.
        com.cinelab.ui.CinelabActivity.pluginsInitialized.collect { initialized ->
            if (initialized) viewModel.loadForProviders(context, com.lagradost.cloudstream3.APIHolder.apis.toList())
        }
    }
    DisposableEffect(lifecycleOwner, viewModel) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME && com.cinelab.ui.CinelabActivity.pluginsInitialized.value) {
                viewModel.loadForProviders(context, com.lagradost.cloudstream3.APIHolder.apis.toList())
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // Restore window state if needed, then save Home's baseline
    // This provides a fallback when the player cannot restore window state on exit
    // (e.g., when insetsController is unavailable)
    DisposableEffect(Unit) {
        val activity = context as? android.app.Activity
        activity?.let { act ->
            // IMPORTANT: Check and restore FIRST, before saving baseline
            // This prevents capturing altered state (e.g., hidden bars) as the baseline
            com.cinelab.ui.player.WindowStateManager.checkAndRestore(act)
            
            // Now save Home's intended window state as the baseline
            // (will be skipped if restoration is still pending)
            com.cinelab.ui.player.WindowStateManager.saveHomeWindowState(act)
        }
        
        onDispose { }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .semantics { contentDescription = "Cinelab home screen" }
            .background(colors.background)
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(bottom = 24.dp),
        ) {
        // Hero banner
        if (heroItems.isNotEmpty() || isLoading) {
            item(key = "hero") {
                androidx.compose.animation.Crossfade(targetState = isLoading, label = "home-hero") { loading ->
                if (loading) {
                    val shimmer = rememberShimmerPhase()
                    Column {
                        Box(Modifier.fillMaxWidth().height(264.dp).shimmerPlaceholder(shimmer, colors.surface2, colors.surface3))
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            items(6) { PosterSkeleton(shimmerPhase = shimmer) }
                        }
                    }
                } else if (heroItems.isNotEmpty()) {
                HeroBanner(
                    items = heroItems,
                    onPlay = { item ->
                        navController.navigate(
                            CinelabDestination.Player.createRoute(
                                providerName = item.providerName ?: "",
                                providerUrl = item.providerUrl ?: "",
                                title = item.title ?: "",
                                posterUrl = item.posterUrl.orEmpty()
                            )
                        )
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
        val keyedRows = stableOccurrenceKeys(homeRows) { row ->
            "${row.providerName.orEmpty().length}:${row.providerName.orEmpty()}:${row.title}"
        }
        val filteredRows = if (matchTypes == null) {
            keyedRows
        } else {
            keyedRows.mapNotNull { keyed ->
                val row = keyed.value
                val filtered = row.items.filter { item ->
                    val label = item.typeLabel?.lowercase() ?: ""
                    matchTypes.any { label.contains(it) }
                }
                if (filtered.isNotEmpty()) keyed.copy(value = row.copy(items = filtered)) else null
            }
        }
        items(filteredRows, key = { "home-row:${it.key}" }) { keyed ->
            HomeRowSection(
                row = keyed.value,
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

        // Empty state with retry
        if (!isLoading && homeRows.isEmpty() && heroItems.isEmpty()) {
            item(key = "empty") {
                val emptyReason = (homeState as? HomeState.Empty)?.reason
                val noExtensions = emptyReason == CinelabBridge.HomeLoadResult.EmptyReason.NoExtensions
                val noHomeProviders = emptyReason == CinelabBridge.HomeLoadResult.EmptyReason.NoHomeProviders
                EmptyState(
                    title = when {
                        noExtensions -> "No extensions installed"
                        noHomeProviders -> "No Home providers available"
                        homeState is HomeState.Error -> "Unable to load Home"
                        else -> "No Home content available"
                    },
                    description = when {
                        noExtensions -> "Install a community extension to start watching."
                        noHomeProviders -> "The available providers do not offer a Home page."
                        homeState is HomeState.Error -> "Failed to load content. Please try again."
                        else -> "No content was returned. Please try again."
                    },
                    ctaText = if (noExtensions) "Browse extensions" else "Retry",
                    onCta = if (noExtensions) {
                        { navController.navigate(CinelabDestination.Extensions.route) }
                    } else {
                        { viewModel.loadHomeContent(context, forceRefresh = true) }
                    },
                )
            }
        }
        
        // Show refreshing indicator at bottom when refreshing in background
        if (isRefreshing) {
            item(key = "refreshing") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CinelabSpinner()
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = "Refreshing content…",
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                }
            }
        }
        
        // Show error banner if there's an error but we have cached content
        val errorMsg = (homeState as? HomeState.Success)?.error
        if (errorMsg != null && homeRows.isNotEmpty()) {
            item(key = "error-banner") {
                Surface(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(16.dp),
                    color = Color(0xFFE50914).copy(alpha = 0.1f),
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(16.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Icon(
                            CinelabIcons.Warning,
                            contentDescription = null,
                            tint = Color(0xFFE50914),
                            modifier = Modifier.size(24.dp)
                        )
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Refresh failed",
                                color = Color.White,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Text(
                                text = "Showing available content. Use the refresh button to retry.",
                                color = Color.White.copy(alpha = 0.7f),
                                fontSize = 12.sp
                            )
                        }
                    }
                }
            }
        }
    }
    
    // Add a FloatingActionButton for manual refresh
    androidx.compose.material3.FloatingActionButton(
        onClick = { viewModel.loadHomeContent(context, forceRefresh = true) },
        modifier = Modifier
            .align(Alignment.BottomEnd)
            .padding(16.dp)
            .navigationBarsPadding(),
        containerColor = Color(0xFFE50914),
        contentColor = Color.White
    ) {
        Icon(
            CinelabIcons.Refresh,
            contentDescription = "Refresh",
            modifier = Modifier.size(24.dp)
        )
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
            items(stableOccurrenceKeys(row.items) { it.id }, key = { it.key }) { keyed ->
                val item = keyed.value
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
