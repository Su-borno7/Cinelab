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
import com.cinelab.ui.sources.*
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
    initialProviderName: String,
    initialProviderUrl: String,
    groupPayload: String? = null,
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val colors = LocalCinelabColors.current
    val scope = rememberCoroutineScope()
    val healthStore = remember(context) { SourceHealthStore(context) }
    val group = remember(groupPayload) { parseSourceGroup(groupPayload) }
    val original = remember(initialProviderName, initialProviderUrl, group) {
        group?.let { candidateGroup ->
            candidateGroup.sources.firstOrNull { it.name == healthStore.preferred(candidateGroup.key) }
        } ?: ProviderSource(initialProviderName, initialProviderUrl)
    }
    var requestedSource by remember(original) { mutableStateOf(original) }
    var activeSource by remember(original) { mutableStateOf(original) }
    val providerName = activeSource.name
    val providerUrl = activeSource.url
    var fallbackStatus by remember { mutableStateOf<String?>(null) }
    var sourceMenuOpen by remember { mutableStateOf(false) }
    var selectedSeason by remember { mutableIntStateOf(0) }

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

    // Keep the source identity paired with the detail response on every fallback.
    LaunchedEffect(requestedSource, retryKey, group) {
        hasError.value = false
        isLoading.value = true
        fallbackStatus = null
        detailState.value = null
        try {
            val order = fallbackOrder(requestedSource, group?.sources.orEmpty(), healthStore::health)
            val result = firstSuccessfulSource(order, onAttempt = { index, _ ->
                fallbackStatus = if (index > 0) "Trying backup source…" else null
            }) { source ->
                val start = android.os.SystemClock.elapsedRealtime()
                val value = if ((group?.sources?.size ?: 0) > 1) kotlinx.coroutines.withTimeoutOrNull(10_000L) {
                    withContext(Dispatchers.IO) { CinelabBridge.loadDetail(context, source.name, source.url) }
                } else withContext(Dispatchers.IO) { CinelabBridge.loadDetail(context, source.name, source.url) }
                healthStore.record(source.name, value != null, android.os.SystemClock.elapsedRealtime() - start)
                value
            }
            if (result == null) hasError.value = true else {
                activeSource = result.source
                selectedSeason = 0
                detailState.value = result.value
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            hasError.value = true
        } finally {
            fallbackStatus = null
            isLoading.value = false
        }
    }
    var isInLibrary by remember(providerUrl, providerName) { mutableStateOf(false) }
    LaunchedEffect(providerUrl, providerName) {
        isInLibrary = withContext(Dispatchers.IO) { CinelabBridge.isInLibrary(providerUrl, providerName) }
    }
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
    var downloadEpisodeUrl by remember { mutableStateOf<String?>(null) }
    val collectionStore = remember(context) { CollectionStore(context) }
    val snackbarHostState = LocalSnackbarHost.current

    fun openPlayer(route: String, season: String? = null, episode: Int? = null) {
        navController.navigate(route)
        navController.currentBackStackEntry?.savedStateHandle?.apply {
            if (group != null && groupPayload != null) set(SOURCE_GROUP_STATE, groupPayload)
            if (season != null && episode != null) {
                set(SOURCE_SEASON_STATE, season)
                set(SOURCE_EPISODE_STATE, episode)
            }
        }
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
    ) {
        fallbackStatus?.let { status -> item(key = "fallback-status") {
            Text(status, color = colors.text, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
        } }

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

            )
        }

        item(key = "title-actions") {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AccentButton(text = "▶ Play", enabled = detailState.value != null, onClick = {
                    val detail = detailState.value
                    val firstSeason = detail?.seasons?.firstOrNull { season -> season.episodes.any { !it.url.isNullOrBlank() } }
                    val firstEpisode = firstSeason?.episodes?.firstOrNull { !it.url.isNullOrBlank() }
                    val episodeUrl = firstEpisode?.url
                    if (episodeUrl != null) {
                        val episodeTitle = firstEpisode.title?.takeIf { it.isNotBlank() } ?: "Episode ${firstEpisode.number}"
                        openPlayer(CinelabDestination.Player.createRoute(providerName, episodeUrl,
                            "${detail?.title.orEmpty()} - $episodeTitle", isEpisode = true, parentUrl = providerUrl,
                            posterUrl = detail?.posterUrl.orEmpty()), season = firstSeason?.name, episode = firstEpisode.number)
                    } else {
                        openPlayer(CinelabDestination.Player.createRoute(
                            providerName, providerUrl, detail?.title.orEmpty(), posterUrl = detail?.posterUrl.orEmpty()))
                    }
                })
                val currentGroup = group
                if (currentGroup != null && currentGroup.sources.size > 1) {
                    Box {
                        GhostButton(text = "Source: $providerName", modifier = Modifier.widthIn(max = 190.dp), onClick = { sourceMenuOpen = true })
                        DropdownMenu(expanded = sourceMenuOpen, onDismissRequest = { sourceMenuOpen = false }) {
                            rankSources(currentGroup.sources, { it.name }, healthStore::health, healthStore.preferred(currentGroup.key)).forEach { source ->
                                DropdownMenuItem(text = { Text(source.name) }, onClick = {
                                    sourceMenuOpen = false
                                    healthStore.remember(currentGroup.key, source.name)
                                    if (requestedSource == source) retryKey++ else requestedSource = source
                                })
                            }
                        }
                    }
                }
                IconButton(modifier = Modifier.clip(RoundedCornerShape(50)).background(colors.surface2).border(1.dp, colors.accent.copy(alpha = 0.25f), RoundedCornerShape(50)), onClick = { showLibraryDialog = true }, enabled = detailState.value != null) {
                    Icon(if (isInLibrary) CinelabIcons.Bookmark else CinelabIcons.BookmarkBorder,
                        contentDescription = if (isInLibrary) "Bookmarked" else "Bookmark", tint = colors.text)
                }
                GhostButton(text = "Lists", onClick = { showListsDialog = true }, enabled = detailState.value != null && providerName.isNotBlank() && providerUrl.isNotBlank())
                IconButton(modifier = Modifier.clip(RoundedCornerShape(50)).background(colors.surface2).border(1.dp, colors.accent.copy(alpha = 0.25f), RoundedCornerShape(50)), onClick = { downloadEpisodeUrl = null; showDownloadDialog = true }, enabled = detailState.value != null && providerName.isNotBlank() && providerUrl.isNotBlank()) {
                    Icon(CinelabIcons.Download, contentDescription = "Download", tint = colors.text)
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

        // Episode rows are part of the outer lazy list, so long seasons remain scrollable.
        val episodes = detailState.value?.seasons?.getOrNull(selectedSeason)?.episodes.orEmpty()
        items(episodes) { ep ->
            EpisodeButton(
                number = ep.number,
                title = ep.title,
                isWatched = ep.url != null && ep.url in watchedUrls,
                onDownload = if (ep.url != null) ({ downloadEpisodeUrl = ep.url; showDownloadDialog = true }) else null,
                onClick = episodeClick@{
                    val episodeData = ep.url ?: return@episodeClick
                    openPlayer(CinelabDestination.Player.createRoute(
                        providerName = providerName, providerUrl = episodeData,
                        title = "${detailState.value?.title.orEmpty()} - ${ep.title?.takeIf { it.isNotBlank() } ?: "Episode ${ep.number}"}",
                        isEpisode = true, parentUrl = providerUrl, posterUrl = detailState.value?.posterUrl.orEmpty()),
                        season = detailState.value?.seasons?.getOrNull(selectedSeason)?.name, episode = ep.number)
                },
            )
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
        DownloadPickerDialog(provider = providerName, url = providerUrl, initialEpisodeUrl = downloadEpisodeUrl,
            onStarted = { confirmation ->
                showDownloadDialog = false
                scope.launch { snackbarHostState.showSnackbar(confirmation) }
            }, onDismiss = { showDownloadDialog = false })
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
@OptIn(ExperimentalLayoutApi::class)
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
) {
    val colors = LocalCinelabColors.current

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 280.dp),
    ) {
        // Backdrop
        if (backdropUrl != null) {
            AsyncImage(
                model = backdropUrl,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier.matchParentSize(),
            )
        } else {
            Box(modifier = Modifier.matchParentSize().background(colors.surface2))
        }

        // Gradient overlays
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(
                    Brush.horizontalGradient(
                        colors = listOf(
                            colors.background,
                            colors.background.copy(alpha = 0.88f),
                            colors.background.copy(alpha = 0.50f),
                        ),
                        startX = 0f,
                        endX = 800f,
                    )
                )
        )
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(
                    Brush.verticalGradient(
                        colors = listOf(colors.background.copy(alpha = 0.35f), colors.background.copy(alpha = 0.92f)),
                    )
                )
        )

        // Back button
        IconButton(
            onClick = onBack,
            modifier = Modifier
                .statusBarsPadding()
                .padding(12.dp)
                .clip(CircleShape)
                .background(Color.Black.copy(alpha = 0.65f)),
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
                .padding(start = 16.dp, end = 16.dp, top = 84.dp, bottom = 24.dp)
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
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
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
                                    maxLines = 1,
                                    softWrap = false,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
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
    title: String?,
    isWatched: Boolean,
    onDownload: (() -> Unit)?,
    onClick: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(8.dp)).background(colors.surface2)
            .border(1.dp, if (isWatched) colors.ok.copy(alpha = 0.4f) else colors.border, RoundedCornerShape(8.dp)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f).clickable(onClick = onClick).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("EP $number", color = colors.accent, fontWeight = FontWeight.Bold, fontSize = 11.sp)
            Spacer(Modifier.width(12.dp))
            Text(title?.takeIf { it.isNotBlank() } ?: "Episode $number", color = colors.text,
                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            if (isWatched) Text(" ✓", color = colors.ok)
        }
        IconButton(onClick = { onDownload?.invoke() }, enabled = onDownload != null) {
            Icon(CinelabIcons.Download, contentDescription = "Download episode $number", tint = colors.text)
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
    val imdbId: String? = null,
    val tmdbId: String? = null,
    val tvdbId: String? = null,
    val malId: String? = null,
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
