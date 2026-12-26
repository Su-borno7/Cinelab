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
                        Box(Modifier.fillMaxWidth().height(360.dp).shimmerPlaceholder(shimmer, colors.surface2, colors.surface3))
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
    var currentIndex by remember(items) { mutableIntStateOf(0) }
    val currentItem = items.getOrNull(currentIndex) ?: return
    LaunchedEffect(currentIndex, items) {
        if (items.size > 1) {
            kotlinx.coroutines.delay(7000)
            currentIndex = (currentIndex + 1) % items.size
        }
    }

    Box(
        modifier = Modifier.fillMaxWidth().height(360.dp)
            .padding(horizontal = 16.dp, vertical = 8.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(Color(0xFF141018))
            .border(1.dp, Color.White.copy(alpha = 0.10f), RoundedCornerShape(16.dp)),
    ) {
        androidx.compose.animation.Crossfade(
            targetState = currentItem,
            animationSpec = androidx.compose.animation.core.tween(650),
            label = "featured-item",
        ) { item ->
            Box(Modifier.fillMaxSize()) {
                // Most providers expose portrait posters as backdrops. Fit rather than stretch
                // or crop them, against a dark gradient that fills the remaining space.
                if (item.backdropUrl != null || item.posterUrl != null) {
                    AsyncImage(model = item.backdropUrl ?: item.posterUrl, contentDescription = null,
                        contentScale = ContentScale.Fit, alignment = Alignment.CenterEnd,
                        modifier = Modifier.fillMaxHeight().fillMaxWidth(0.78f).align(Alignment.CenterEnd))
                }
                Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(
                    Color(0xF20B080C), Color(0xA90B080C), Color(0x260B080C)))))
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(
                    Color(0x33080508), Color.Transparent, Color(0xD10B080C), Color(0xFF0B080C)))))
                Column(
                    modifier = Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 36.dp),
                    verticalArrangement = Arrangement.Bottom,
                ) {
                    Text("FEATURED", modifier = Modifier
                        .background(colors.accent, RoundedCornerShape(5.dp))
                        .padding(horizontal = 9.dp, vertical = 4.dp),
                        fontSize = 9.sp, fontWeight = FontWeight.Black, color = colors.accentContrast, letterSpacing = 1.3.sp)
                    Spacer(Modifier.height(10.dp))
                    Text(item.title, fontSize = 26.sp, fontWeight = FontWeight.Black, color = Color.White,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 29.sp)
                    if (item.year != null || item.rating != null) {
                        Spacer(Modifier.height(6.dp))
                        Text(listOfNotNull(item.year, item.rating).joinToString("  •  "), color = Color(0xFFE3DEE2),
                            fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                    }
                    if (!item.plot.isNullOrBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(item.plot, fontSize = 12.sp, color = Color(0xFFE7E1E4),
                            maxLines = 2, overflow = TextOverflow.Ellipsis, lineHeight = 17.sp)
                    }
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Button(onClick = { onPlay(item) }, shape = RoundedCornerShape(99.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = colors.accent, contentColor = colors.accentContrast),
                            contentPadding = PaddingValues(horizontal = 20.dp)) { Text("▶ Play", fontWeight = FontWeight.Bold) }
                        OutlinedButton(onClick = { onInfo(item) }, shape = RoundedCornerShape(99.dp),
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                            border = androidx.compose.foundation.BorderStroke(1.dp, Color.White.copy(alpha = 0.6f)),
                            contentPadding = PaddingValues(horizontal = 16.dp)) { Text("More info") }
                    }
                }
            }
        }
        if (items.size > 1) {
            Row(modifier = Modifier.align(Alignment.BottomStart).padding(start = 22.dp, bottom = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                items.forEachIndexed { index, _ ->
                    Box(Modifier.size(if (index == currentIndex) 18.dp else 7.dp, 7.dp)
                        .clip(RoundedCornerShape(99.dp))
                        .background(if (index == currentIndex) colors.accent else Color.White.copy(alpha = 0.48f))
                        .clickable { currentIndex = index }
                        .semantics { contentDescription = "Featured item ${index + 1}" })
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
