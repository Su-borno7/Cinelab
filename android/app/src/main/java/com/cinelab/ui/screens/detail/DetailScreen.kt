package com.cinelab.ui.screens.detail

import com.cinelab.ui.theme.CinelabIcons
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.components.AccentButton

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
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
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.*
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.cinelab.ui.collections.CollectionStore
import com.cinelab.ui.collections.TitleListsDialog
import com.cinelab.ui.downloads.DownloadPickerDialog
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import com.cinelab.ui.theme.LocalSnackbarHost
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Detail screen matching the desktop's #screen-detail — "dossier" layout:
 * - Full-width backdrop with gradient overlays
 * - Poster + info side-by-side
 * - Badges (year, duration, content rating, score)
 * - Plot, tags, cast
 * - Episode browser (season selector + episode grid)
 * - Recommendations
 * - Source links / play buttons
 */
@Composable
fun DetailScreen(
    navController: NavHostController,
    providerName: String,
    providerUrl: String,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val colors = LocalCinelabColors.current
    val scope = rememberCoroutineScope()

    val detailState = remember { mutableStateOf<DetailData?>(null) }
    val isLoading = remember { mutableStateOf(true) }
    val hasError = remember { mutableStateOf(false) }
    var retryKey by remember { mutableIntStateOf(0) }
    var progressRefresh by remember { mutableIntStateOf(0) }
    var watchedUrls by remember { mutableStateOf<Set<String>>(emptySet()) }
    LaunchedEffect(detailState.value, progressRefresh, providerName) {
        val urls = detailState.value?.seasons?.flatMap { it.episodes }?.mapNotNull { it.url } ?: emptyList()
        watchedUrls = withContext(Dispatchers.IO) {
            urls.filter { isEpisodeWatched(CinelabBridge.getWatchProgress(it, providerName)) }.toSet()
        }
    }

    // Load detail data from bridge
    LaunchedEffect(providerName, providerUrl, retryKey) {
        try {
            hasError.value = false
            isLoading.value = true
            val data = withContext(Dispatchers.IO) { CinelabBridge.loadDetail(context, providerName, providerUrl) }
            detailState.value = data
            if (data == null) hasError.value = true
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("DetailScreen", "Load failed: ${e.javaClass.simpleName}")
            hasError.value = true
        } finally {
            isLoading.value = false
        }
    }
    var selectedSeason by remember { mutableIntStateOf(0) }
    var isInLibrary by remember(providerUrl, providerName) { mutableStateOf(false) }
    DisposableEffect(lifecycleOwner, providerUrl, providerName) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                progressRefresh++
                scope.launch {
                    isInLibrary = withContext(Dispatchers.IO) { CinelabBridge.isInLibrary(providerUrl, providerName) }
                }
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    var showLibraryDialog by remember { mutableStateOf(false) }
    var showListsDialog by remember { mutableStateOf(false) }
    var showDownloadDialog by remember { mutableStateOf(false) }
    val collectionStore = remember(context) { CollectionStore(context) }
    val snackbarHostState = LocalSnackbarHost.current

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
    ) {
        // Hero section with backdrop
        item(key = "hero") {
            DetailHero(
                title = detailState.value?.title ?: if (hasError.value) "Details unavailable" else "Loading…",
                backdropUrl = detailState.value?.backdropUrl,
                posterUrl = detailState.value?.posterUrl,
                year = detailState.value?.year,
                duration = detailState.value?.duration,
                rating = detailState.value?.contentRating,
                score = detailState.value?.score,
                typeLabel = detailState.value?.typeLabel,
                plot = detailState.value?.plot,
                tags = detailState.value?.tags ?: emptyList(),
                onBack = { navController.popBackStack() },
                onPlay = {
                    navController.navigate(
                        CinelabDestination.Player.createRoute(
                            providerName = providerName,
                            providerUrl = providerUrl,
                            title = detailState.value?.title ?: ""
                        )
                    )
                },
                isInLibrary = isInLibrary,
                onToggleLibrary = {
                    // Show selection dialog for both add and remove actions
                    if (detailState.value != null) {
                        showLibraryDialog = true
                    }
                },
                isLoading = isLoading.value || detailState.value == null,
            )
        }

        item(key = "title-lists") {
            Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                OutlinedButton(onClick = { showListsDialog = true }, enabled = detailState.value != null && providerName.isNotBlank() && providerUrl.isNotBlank()) {
                    Text("Lists")
                }
                Spacer(Modifier.width(8.dp))
                OutlinedButton(onClick = { showDownloadDialog = true }, enabled = detailState.value != null && providerName.isNotBlank() && providerUrl.isNotBlank()) {
                    Text("Download")
                }
            }
        }

        // Cast section
        item(key = "cast") {
            val cast = detailState.value?.cast ?: emptyList()
            if (cast.isNotEmpty()) {
                Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 16.dp)) {
                    Text(
                        text = "Cast",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                        modifier = Modifier.padding(bottom = 12.dp),
                    )
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        items(cast) { actor ->
                            ActorCard(name = actor.name, role = actor.role, photoUrl = actor.photoUrl)
                        }
                    }
                }
            }
        }

        // Episode browser (for series)
        item(key = "episodes-header") {
            val seasons = detailState.value?.seasons ?: emptyList()
            if (seasons.isNotEmpty()) {
                Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(
                            text = "Episodes",
                            fontSize = 16.sp,
                            fontWeight = FontWeight.Bold,
                            color = colors.text,
                        )
                        SeasonSelector(
                            seasons = seasons,
                            selectedIndex = selectedSeason,
                            onSelected = { selectedSeason = it },
                        )
                    }
                    Spacer(Modifier.height(12.dp))
                }
            }
        }

        // Episode grid
        item(key = "episodes") {
            val episodes = detailState.value?.seasons?.getOrNull(selectedSeason)?.episodes ?: emptyList()
            if (episodes.isNotEmpty()) {
                // Use actual screen width to calculate column count dynamically
                val screenWidthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp.dp
                val usableWidth = screenWidthDp - 32.dp // 16dp padding on each side
                val colWidth = 52.dp + 8.dp // minSize + spacing
                val estimatedCols = (usableWidth / colWidth).toInt().coerceAtLeast(3)
                val rowCount = (episodes.size + estimatedCols - 1) / estimatedCols
                val gridHeight = (rowCount * 60 + (rowCount - 1) * 8).dp

                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 52.dp),
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.height(gridHeight.coerceAtMost(500.dp)),
                ) {
                    items(episodes) { ep ->
                        EpisodeButton(
                            number = ep.number,
                            isWatched = ep.url != null && ep.url in watchedUrls,
                            onClick = episodeClick@{
                                val episodeData = ep.url ?: return@episodeClick
                                navController.navigate(
                                    CinelabDestination.Player.createRoute(
                                        providerName = providerName,
                                        providerUrl = episodeData,
                                        title = "${detailState.value?.title ?: ""} - ${ep.title ?: "Episode ${ep.number}"}",
                                        isEpisode = true,
                                        parentUrl = providerUrl
                                    )
                                )
                            },
                        )
                    }
                }
                Spacer(Modifier.height(16.dp))
            }
        }

        // Recommendations
        item(key = "recommendations-header") {
            val recs = detailState.value?.recommendations ?: emptyList()
            if (recs.isNotEmpty()) {
                SectionHeader(
                    title = "You might also like",
                    modifier = Modifier.padding(horizontal = 16.dp),
                )
            }
        }
        item(key = "recommendations") {
            val recs = detailState.value?.recommendations ?: emptyList()
            if (recs.isNotEmpty()) {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    items(recs) { item ->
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
                        )
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }

        // Loading placeholder
        if (isLoading.value) {
            item(key = "loading") {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(32.dp),
                    horizontalArrangement = Arrangement.Center,
                ) {
                    CinelabSpinner()
                }
            }
        }

        // Error state with retry
        if (!isLoading.value && hasError.value) {
            item(key = "error") {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = "Failed to load details",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.text,
                    )
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "The provider could not load this title. Check your connection or try another source.",
                        fontSize = 12.sp,
                        color = colors.textMuted,
                    )
                    Spacer(Modifier.height(16.dp))
                    AccentButton(
                        text = "Retry",
                        onClick = {
                            retryKey++
                        },
                    )
                }
            }
        }
    }

    if (showDownloadDialog) {
        DownloadPickerDialog(provider = providerName, url = providerUrl, onDismiss = { showDownloadDialog = false })
    }

    if (showListsDialog) {
        val detail = detailState.value
        if (detail != null) {
            TitleListsDialog(store = collectionStore, provider = providerName, url = providerUrl,
                title = detail.title, posterUrl = detail.posterUrl, typeLabel = detail.typeLabel,
                onBookmarked = { isInLibrary = true }, onDismiss = { showListsDialog = false })
        }
    }

    // Library status selection dialog — lets user choose to add or remove
    if (showLibraryDialog) {
        val title = detailState.value?.title ?: "this title"
        AlertDialog(
            onDismissRequest = { showLibraryDialog = false },
            title = {
                Text(
                    text = if (isInLibrary) "Library" else "Add to library",
                    fontWeight = FontWeight.Bold,
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (isInLibrary) {
                        Text(
                            text = "\"$title\" is in your library.",
                            fontSize = 13.sp,
                            color = colors.textMuted,
                        )
                    } else {
                        Text(
                            text = "Choose a list for \"$title\":",
                            fontSize = 13.sp,
                            color = colors.textMuted,
                        )
                    }
                    Spacer(Modifier.height(4.dp))

                    // "My Library" option (always available)
                    val librarySelected = isInLibrary
                    Surface(
                        onClick = {
                            showLibraryDialog = false
                            if (librarySelected) {
                                // Remove from library
                                scope.launch {
                                    val result = CinelabBridge.removeFromLibrary(providerUrl, providerName)
                                    when (result) {
                                        is CinelabBridge.LibraryResult.Removed -> {
                                            isInLibrary = false
                                            snackbarHostState.showSnackbar("Removed from library")
                                        }
                                        is CinelabBridge.LibraryResult.Error -> {
                                            isInLibrary = withContext(Dispatchers.IO) { CinelabBridge.isInLibrary(providerUrl, providerName) }
                                            snackbarHostState.showSnackbar(result.reason)
                                        }
                                        else -> {}
                                    }
                                }
                            } else {
                                // Add to library
                                scope.launch {
                                    val result = CinelabBridge.addToLibrary(
                                        providerUrl = providerUrl,
                                        providerName = providerName,
                                        title = detailState.value?.title ?: "",
                                        posterUrl = detailState.value?.posterUrl,
                                        typeLabel = detailState.value?.typeLabel,
                                    )
                                    when (result) {
                                        is CinelabBridge.LibraryResult.Added -> {
                                            isInLibrary = true
                                            snackbarHostState.showSnackbar("Added to library")
                                        }
                                        is CinelabBridge.LibraryResult.Error -> {
                                            snackbarHostState.showSnackbar(result.reason)
                                        }
                                        else -> {}
                                    }
                                }
                            }
                        },
                        color = if (librarySelected) colors.accentSoft else colors.surface2,
                        shape = RoundedCornerShape(8.dp),
                    ) {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon(
                                imageVector = if (librarySelected) CinelabIcons.Bookmark else CinelabIcons.BookmarkBorder,
                                contentDescription = null,
                                tint = if (librarySelected) colors.accent else colors.textMuted,
                                modifier = Modifier.size(20.dp),
                            )
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = "My Library",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (librarySelected) colors.accent else colors.text,
                                )
                                Text(
                                    text = if (librarySelected) "Tap to remove" else "Save for later",
                                    fontSize = 11.sp,
                                    color = colors.textFaint,
                                )
                            }
                            if (librarySelected) {
                                Text(
                                    text = "✓",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = colors.accent,
                                )
                            }
                        }
                    }
                }
            },
            confirmButton = {
                // Only show remove button if already in library
                if (isInLibrary) {
                    TextButton(onClick = {
                        showLibraryDialog = false
                        scope.launch {
                            val result = CinelabBridge.removeFromLibrary(providerUrl, providerName)
                            when (result) {
                                is CinelabBridge.LibraryResult.Removed -> {
                                    isInLibrary = false
                                    snackbarHostState.showSnackbar("Removed from library")
                                }
                                is CinelabBridge.LibraryResult.Error -> {
                                    isInLibrary = withContext(Dispatchers.IO) { CinelabBridge.isInLibrary(providerUrl, providerName) }
                                    snackbarHostState.showSnackbar(result.reason)
                                }
                                else -> {}
                            }
                        }
                    }) {
                        Text("Remove", color = Color(0xFFE53935))
                    }
                }
            },
            dismissButton = {
                TextButton(onClick = { showLibraryDialog = false }) {
                    Text("Cancel")
                }
            },
            containerColor = colors.surface,
            titleContentColor = colors.text,
            textContentColor = colors.textMuted,
        )
    }
}

/**
 * Detail hero section — backdrop + poster + info, matching desktop's .detail-hero
 */
@Composable
private fun DetailHero(
    title: String,
    backdropUrl: String?,
    posterUrl: String?,
    year: String?,
    duration: String?,
    rating: String?,
    score: String?,
    typeLabel: String?,
    plot: String?,
    tags: List<String>,
    onBack: () -> Unit,
    onPlay: () -> Unit,
    isInLibrary: Boolean,
    onToggleLibrary: () -> Unit,
    isLoading: Boolean = false,
) {
    val colors = LocalCinelabColors.current

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(360.dp),
    ) {
        // Backdrop
        if (backdropUrl != null) {
            AsyncImage(
                model = backdropUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Box(modifier = Modifier.fillMaxSize().background(colors.surface2))
        }

        // Gradient overlays
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.horizontalGradient(
                        colors = listOf(
                            colors.background,
                            colors.background.copy(alpha = 0.58f),
                            Color.Transparent,
                        ),
                        startX = 0f,
                        endX = 800f,
                    )
                )
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(Color.Transparent, colors.background),
                        startY = 300f,
                    )
                )
        )

        // Back button
        IconButton(
            onClick = onBack,
            modifier = Modifier
                .statusBarsPadding()
                .padding(12.dp),
        ) {
            Icon(
                imageVector = CinelabIcons.ArrowBack,
                contentDescription = "Back",
                tint = Color.White,
                modifier = Modifier.size(24.dp),
            )
        }

        // Content — poster + info
        Row(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(horizontal = 16.dp, vertical = 24.dp)
                .fillMaxWidth(),
        ) {
            // Poster
            if (posterUrl != null) {
                AsyncImage(
                    model = posterUrl,
                    contentDescription = title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier
                        .width(120.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(8.dp))
                        .border(
                            1.dp,
                            colors.accent.copy(alpha = 0.35f),
                            RoundedCornerShape(8.dp),
                        ),
                )
                Spacer(Modifier.width(16.dp))
            }

            // Info column
            Column(modifier = Modifier.weight(1f)) {
                // Type badge
                if (typeLabel != null) {
                    Box(
                        modifier = Modifier
                            .background(colors.accent, RoundedCornerShape(4.dp))
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                    ) {
                        Text(
                            text = typeLabel.uppercase(),
                            fontSize = 9.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = colors.accentContrast,
                            letterSpacing = 1.4.sp,
                        )
                    }
                    Spacer(Modifier.height(8.dp))
                }

                // Title
                Text(
                    text = title,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.text,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    lineHeight = 28.sp,
                )

                // Meta row
                Spacer(Modifier.height(8.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (year != null) MetaItem(year)
                    if (duration != null) MetaItem(duration)
                    if (rating != null) MetaItem(rating)
                    if (score != null) {
                        Text(
                            text = "★ $score",
                            fontSize = 13.sp,
                            fontWeight = FontWeight.ExtraBold,
                            color = colors.accent,
                        )
                    }
                }

                // Plot
                if (plot != null) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = plot,
                        fontSize = 12.sp,
                        color = colors.textMuted,
                        maxLines = 3,
                        overflow = TextOverflow.Ellipsis,
                        lineHeight = 18.sp,
                    )
                }

                // Tags
                if (tags.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        tags.take(4).forEach { tag ->
                            Box(
                                modifier = Modifier
                                    .background(colors.surface2, RoundedCornerShape(99.dp))
                                    .border(1.dp, colors.borderSoft, RoundedCornerShape(99.dp))
                                    .padding(horizontal = 10.dp, vertical = 4.dp),
                            ) {
                                Text(
                                    text = tag.uppercase(),
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = colors.textMuted,
                                    letterSpacing = 0.6.sp,
                                )
                            }
                        }
                    }
                }

                // Actions
                Spacer(Modifier.height(12.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    AccentButton(text = "▶ Play", onClick = onPlay, enabled = !isLoading)
                    IconButton(
                        onClick = onToggleLibrary,
                        enabled = !isLoading,
                        modifier = Modifier
                            .size(40.dp)
                            .clip(CircleShape)
                            .background(if (isInLibrary) colors.accentSoft else colors.surface2),
                    ) {
                        Icon(
                            imageVector = if (isInLibrary) CinelabIcons.Bookmark else CinelabIcons.BookmarkBorder,
                            contentDescription = if (isInLibrary) "In library" else "Add to library",
                            tint = if (isInLibrary) colors.accent else colors.textMuted,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun MetaItem(text: String) {
    val colors = LocalCinelabColors.current
    Text(
        text = text,
        fontSize = 12.sp,
        color = colors.textMuted,
        fontWeight = FontWeight.SemiBold,
        letterSpacing = 0.3.sp,
    )
}

@Composable
private fun ActorCard(name: String, role: String?, photoUrl: String?) {
    val colors = LocalCinelabColors.current

    Column(
        modifier = Modifier.width(84.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            modifier = Modifier
                .size(62.dp)
                .clip(CircleShape)
                .background(colors.surface3)
                .border(1.dp, colors.borderSoft, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (photoUrl != null) {
                AsyncImage(
                    model = photoUrl,
                    contentDescription = name,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize().clip(CircleShape),
                )
            } else {
                Text(
                    text = name.firstOrNull()?.uppercase() ?: "?",
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.textFaint,
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            text = name,
            fontSize = 9.5.sp,
            color = colors.textMuted,
            maxLines = 2,
            lineHeight = 12.sp,
        )
        if (role != null) {
            Text(
                text = role,
                fontSize = 8.sp,
                color = colors.textFaint,
                maxLines = 1,
            )
        }
    }
}

@Composable
private fun SeasonSelector(
    seasons: List<SeasonData>,
    selectedIndex: Int,
    onSelected: (Int) -> Unit,
) {
    LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        items(seasons.size) { index ->
            val season = seasons[index]
            val isSelected = index == selectedIndex
            val colors = LocalCinelabColors.current

            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(99.dp))
                    .then(
                        if (isSelected) Modifier.background(colors.accent)
                        else Modifier
                            .background(colors.surface2)
                            .border(1.dp, colors.border, RoundedCornerShape(99.dp))
                    )
                    .clickable { onSelected(index) }
                    .padding(horizontal = 14.dp, vertical = 6.dp),
            ) {
                Text(
                    text = season.name,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (isSelected) colors.accentContrast else colors.textMuted,
                )
            }
        }
    }
}

@Composable
private fun EpisodeButton(
    number: Int,
    isWatched: Boolean,
    onClick: () -> Unit,
) {
    val colors = LocalCinelabColors.current

    Box(
        modifier = Modifier
            .aspectRatio(1f)
            .clip(RoundedCornerShape(8.dp))
            .background(colors.surface2)
            .border(
                1.dp,
                if (isWatched) colors.ok.copy(alpha = 0.4f) else colors.border,
                RoundedCornerShape(8.dp),
            )
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "$number",
            fontSize = 13.sp,
            fontWeight = FontWeight.Bold,
            color = if (isWatched) colors.ok else colors.textMuted,
        )
        if (isWatched) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(5.dp)
                    .size(6.dp)
                    .clip(CircleShape)
                    .background(colors.ok),
            )
        }
    }
}

// ═══════════ Data models ═══════════

data class DetailData(
    val title: String,
    val backdropUrl: String?,
    val posterUrl: String?,
    val year: String?,
    val duration: String?,
    val contentRating: String?,
    val score: String?,
    val typeLabel: String?,
    val plot: String?,
    val tags: List<String>,
    val cast: List<ActorData>,
    val seasons: List<SeasonData>,
    val recommendations: List<PosterItem>,
)

data class ActorData(
    val name: String,
    val role: String?,
    val photoUrl: String?,
)

data class SeasonData(
    val name: String,
    val episodes: List<EpisodeData>,
)

data class EpisodeData(
    val number: Int,
    val title: String?,
    val isWatched: Boolean,
    val url: String? = null,
)
