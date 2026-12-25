package com.cinelab.ui.screens.library

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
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
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.*
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors

/**
 * Library screen matching the desktop's #screen-library:
 * - Continue watching section
 * - Collections (custom lists) with chip bar
 * - Bookmarks grid
 * - Clear all action
 */
@Composable
fun LibraryScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val continueWatching = remember { mutableStateListOf<PosterItem>() }
    val bookmarks = remember { mutableStateListOf<PosterItem>() }
    var refreshKey by remember { mutableIntStateOf(0) }
    var isLoading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf(false) }
    var showClearConfirmation by remember { mutableStateOf(false) }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) refreshKey++
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(refreshKey) {
        isLoading = true
        try {
            val (loadedBookmarks, loadedContinue) = withContext(Dispatchers.IO) {
                CinelabBridge.loadLibrary(context) to CinelabBridge.loadContinueWatching(context)
            }
            bookmarks.clear()
            bookmarks.addAll(loadedBookmarks)
            continueWatching.clear()
            continueWatching.addAll(loadedContinue)
            loadError = false
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            loadError = true
        } finally {
            isLoading = false
        }
    }
    if (showClearConfirmation) {
        AlertDialog(
            onDismissRequest = { showClearConfirmation = false },
            title = { Text("Clear library?") },
            text = { Text("This removes all bookmarks and continue-watching progress. Downloaded files are not affected.") },
            confirmButton = {
                TextButton(onClick = {
                    showClearConfirmation = false
                    scope.launch {
                        val cleared = withContext(Dispatchers.IO) { CinelabBridge.clearLibrary() }
                        if (cleared) refreshKey++ else loadError = true
                    }
                }) { Text("Clear") }
            },
            dismissButton = { TextButton(onClick = { showClearConfirmation = false }) { Text("Cancel") } },
        )
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        // Header
        item(key = "header") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column {
                    Text(
                        text = "Library",
                        fontSize = 26.sp,
                        fontWeight = FontWeight.ExtraBold,
                        color = colors.text,
                        letterSpacing = (-0.3).sp,
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Bookmarks and continue watching",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = colors.textFaint,
                        letterSpacing = 1.6.sp,
                    )
                }
                if (bookmarks.isNotEmpty() || continueWatching.isNotEmpty()) {
                    GhostButton(
                        text = "Clear",
                        onClick = { showClearConfirmation = true },
                        small = true,
                    )
                }
            }
        }

        // Continue watching
        if (continueWatching.isNotEmpty()) {
            item(key = "continue-header") {
                SectionHeader(title = "Continue Watching")
            }
            item(key = "continue") {
                LazyRow(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    items(continueWatching, key = { it.id }) { item ->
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
                            progressFraction = item.progressFraction,
                            width = 200.dp,
                        )
                    }
                }
            }
        }

        // Collections are not implemented; show actual bookmarks without fictitious filters.
        val filteredBookmarks = bookmarks
        if (filteredBookmarks.isNotEmpty()) {
            item(key = "bookmarks-header") {
                SectionHeader(title = "Bookmarks")
            }
            item(key = "bookmarks") {
                // Calculate grid height with proper ceiling division to avoid clipping
                val screenWidthDp = androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp.dp
                val usableWidth = screenWidthDp - 32.dp // 16dp padding on each side
                val colWidth = 128.dp + 12.dp // minSize + spacing
                val estimatedCols = (usableWidth / colWidth).toInt().coerceAtLeast(2)
                val rowCount = (filteredBookmarks.size + estimatedCols - 1) / estimatedCols
                val rowHeight = 210.dp // poster height + spacing
                val gridHeight = (rowCount * rowHeight.value).dp.coerceAtLeast(200.dp)

                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 128.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier.height(gridHeight.coerceAtMost(600.dp)),
                ) {
                    items(filteredBookmarks, key = { it.id }) { item ->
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
                            typeLabel = item.typeLabel,
                            subtitle = item.subtitle,
                        )
                    }
                }
            }
        }

        if (isLoading) {
            item(key = "loading") { LinearProgressIndicator(modifier = Modifier.fillMaxWidth()) }
        }
        if (loadError) {
            item(key = "load-error") {
                EmptyState(title = "Unable to update library", description = "Please try again.",
                    ctaText = "Retry", onCta = { refreshKey++ })
            }
        }
        // Empty state
        if (!isLoading && !loadError && continueWatching.isEmpty() && bookmarks.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    title = "Your library is empty",
                    description = "Open any title and press \"Add to library\" — or just start playing something.",
                )
            }
        }
    }
}
