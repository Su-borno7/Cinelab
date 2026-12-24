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
    var selectedCollection by remember { mutableStateOf<String?>(null) }
    val collections = remember { mutableStateListOf("All", "Favorites", "Watch Later") }

    val context = LocalContext.current

    // Placeholder data — in production, loaded from local library store
    val continueWatching = remember { mutableStateListOf<PosterItem>() }
    val bookmarks = remember { mutableStateListOf<PosterItem>() }

    // Load from bridge — re-runs each time the screen becomes visible
    // (LaunchedEffect with a timestamp key ensures reload on navigation back)
    var refreshKey by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        // Increment refresh key whenever this composable is active, triggering a reload.
        // This handles the case where the user plays something and navigates back.
        refreshKey++
    }
    LaunchedEffect(refreshKey) {
        try {
            bookmarks.clear()
            bookmarks.addAll(CinelabBridge.loadLibrary(context))
            continueWatching.clear()
            continueWatching.addAll(CinelabBridge.loadContinueWatching(context))
        } catch (e: Exception) {
            android.util.Log.w("LibraryScreen", "Load failed: ${e.message}")
        }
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
                        onClick = {
                            // Clear both local state AND persisted storage
                            CinelabBridge.clearLibrary()
                            continueWatching.clear()
                            bookmarks.clear()
                        },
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

        // Collections chips
        if (collections.size > 1) {
            item(key = "collections") {
                Column {
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        items(collections, key = { it }) { collection ->
                            CollectionChip(
                                name = collection,
                                isSelected = selectedCollection == collection || (selectedCollection == null && collection == "All"),
                                onClick = {
                                    selectedCollection = if (collection == "All") null else collection
                                },
                            )
                        }
                        item {
                            CollectionChip(
                                name = "+ New list",
                                isSelected = false,
                                isNew = true,
                                onClick = { /* Create new collection */ },
                            )
                        }
                    }
                }
            }
        }

        // Bookmarks grid (filtered by selected collection)
        val filteredBookmarks = when (selectedCollection) {
            "Favorites" -> bookmarks.filter { it.typeLabel?.lowercase()?.contains("movie") == true || it.typeLabel?.lowercase()?.contains("series") == true }
            "Watch Later" -> bookmarks.filter { it.progressFraction != null && it.progressFraction > 0f }
            else -> bookmarks // "All" or null
        }
        if (filteredBookmarks.isNotEmpty()) {
            item(key = "bookmarks-header") {
                SectionHeader(title = if (selectedCollection == null) "Bookmarks" else selectedCollection!!)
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

        // Empty state
        if (continueWatching.isEmpty() && bookmarks.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    title = "Your library is empty",
                    description = "Open any title and press \"Add to library\" — or just start playing something.",
                )
            }
        }
    }
}

@Composable
private fun CollectionChip(
    name: String,
    isSelected: Boolean,
    isNew: Boolean = false,
    onClick: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.pillRadius)

    Box(
        modifier = Modifier
            .clip(shape)
            .then(
                when {
                    isSelected -> Modifier
                        .background(colors.accentSoft, shape)
                        .border(1.dp, colors.accent, shape)
                    isNew -> Modifier
                        .background(androidx.compose.ui.graphics.Color.Transparent, shape)
                        .border(1.dp, colors.border, shape)
                    else -> Modifier
                        .background(colors.surface2, shape)
                        .border(1.dp, colors.border, shape)
                }
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 6.dp),
    ) {
        Text(
            text = name,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            color = when {
                isSelected -> colors.accent
                else -> colors.textMuted
            },
        )
    }
}
