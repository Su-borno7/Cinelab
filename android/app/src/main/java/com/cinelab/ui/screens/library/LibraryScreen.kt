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
import com.cinelab.ui.collections.CollectionStore
import com.cinelab.ui.collections.TitleCollection
import com.cinelab.ui.collections.filterBookmarks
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
    val collectionStore = remember(context) { CollectionStore(context) }
    var collections by remember { mutableStateOf<List<TitleCollection>>(emptyList()) }
    var selectedCollectionId by remember { mutableStateOf<String?>(null) }
    var editingCollection by remember { mutableStateOf<TitleCollection?>(null) }
    var showNameDialog by remember { mutableStateOf(false) }
    var deletingCollection by remember { mutableStateOf<TitleCollection?>(null) }
    var listError by remember { mutableStateOf<String?>(null) }
    var listBusy by remember { mutableStateOf(false) }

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
            val (loadedBookmarks, loadedContinue, collectionsResult) = withContext(Dispatchers.IO) {
                Triple(CinelabBridge.loadLibrary(context), CinelabBridge.loadContinueWatching(context), runCatching { collectionStore.all() })
            }
            val loadedCollections = collectionsResult.getOrNull()
            if (loadedCollections == null) {
                collections = emptyList()
                selectedCollectionId = null
                listError = "Could not load lists. Your bookmarks are still available."
            } else {
                collections = loadedCollections
                listError = null
                if (selectedCollectionId != null && loadedCollections.none { it.id == selectedCollectionId }) selectedCollectionId = null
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

    if (showNameDialog) {
        var name by remember(editingCollection?.id) { mutableStateOf(editingCollection?.name ?: "") }
        var nameError by remember(editingCollection?.id) { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { if (!listBusy) showNameDialog = false },
            title = { Text(if (editingCollection == null) "New list" else "Rename list") },
            text = {
                Column {
                    OutlinedTextField(value = name, onValueChange = { name = it; nameError = null },
                        label = { Text("List name") }, singleLine = true, isError = nameError != null)
                    nameError?.let { Text(it, color = MaterialTheme.colorScheme.error) }
                }
            },
            confirmButton = {
                TextButton(enabled = !listBusy, onClick = {
                    listBusy = true
                    scope.launch {
                        try {
                            val updated = withContext(Dispatchers.IO) {
                                val edit = editingCollection
                                if (edit == null) collectionStore.create(name) else collectionStore.rename(edit.id, name)
                                collectionStore.all()
                            }
                            collections = updated
                            showNameDialog = false
                        } catch (e: IllegalArgumentException) {
                            nameError = e.message ?: "Invalid name"
                        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                        catch (_: Exception) { nameError = "Could not save list. Try again." }
                        finally { listBusy = false }
                    }
                }) { Text("Save") }
            },
            dismissButton = { TextButton(enabled = !listBusy, onClick = { showNameDialog = false }) { Text("Cancel") } },
        )
    }
    deletingCollection?.let { target ->
        AlertDialog(
            onDismissRequest = { if (!listBusy) deletingCollection = null },
            title = { Text("Delete list?") },
            text = { Text("Delete ${target.name}? Your bookmarks will remain in the library.") },
            confirmButton = {
                TextButton(enabled = !listBusy, onClick = {
                    listBusy = true
                    scope.launch {
                        try {
                            collections = withContext(Dispatchers.IO) { collectionStore.delete(target.id); collectionStore.all() }
                            if (selectedCollectionId == target.id) selectedCollectionId = null
                            deletingCollection = null
                            listError = null
                        } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                        catch (_: Exception) { deletingCollection = null; listError = "Could not delete list. Try again." }
                        finally { listBusy = false }
                    }
                }) { Text("Delete") }
            },
            dismissButton = { TextButton(enabled = !listBusy, onClick = { deletingCollection = null }) { Text("Cancel") } },
        )
    }

    val bookmarkColumns = ((androidx.compose.ui.platform.LocalConfiguration.current.screenWidthDp - 32 + 12) / 140)
        .coerceAtLeast(1)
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

        item(key = "collections") {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text("Lists", modifier = Modifier.weight(1f), color = colors.text, fontWeight = FontWeight.Bold)
                    AccentButton(text = "New list", enabled = !isLoading && listError == null, onClick = { editingCollection = null; showNameDialog = true })
                }
                Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    com.cinelab.ui.components.FilterChip(label = "All", selected = selectedCollectionId == null, onClick = { selectedCollectionId = null })
                    collections.forEach { list ->
                        com.cinelab.ui.components.FilterChip(label = list.name, selected = selectedCollectionId == list.id,
                            onClick = { selectedCollectionId = list.id })
                    }
                }
                collections.firstOrNull { it.id == selectedCollectionId }?.let { selected ->
                    Row {
                        GhostButton(text = "Rename", onClick = { editingCollection = selected; showNameDialog = true })
                        GhostButton(text = "Delete", onClick = { deletingCollection = selected }, destructive = true)
                    }
                }
                listError?.let {
                    Text(it, color = MaterialTheme.colorScheme.error)
                    AccentButton(text = "Retry", onClick = { refreshKey++ })
                }
            }
        }

        // Continue watching
        if (continueWatching.isNotEmpty() && selectedCollectionId == null) {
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
                                if (item.canResumeDirectly) {
                                    // Put a valid title detail beneath the player so Back returns
                                    // to the same place as playback launched from Detail.
                                    val detailUrl = if (item.resumeIsEpisode) item.resumeParentUrl else item.providerUrl
                                    if (!detailUrl.isNullOrBlank()) {
                                        navController.navigate(CinelabDestination.Detail.createRoute(item.providerName.orEmpty(), detailUrl))
                                    }
                                    navController.navigate(CinelabDestination.Player.createRoute(
                                        providerName = item.providerName.orEmpty(), providerUrl = item.providerUrl.orEmpty(),
                                        title = item.title, isEpisode = item.resumeIsEpisode,
                                        parentUrl = item.resumeParentUrl.orEmpty(), posterUrl = item.posterUrl.orEmpty()))
                                } else {
                                    navController.navigate(CinelabDestination.Detail.createRoute(item.providerName.orEmpty(), item.providerUrl.orEmpty()))
                                }
                            },
                            progressFraction = item.progressFraction,
                            width = 128.dp,
                        )
                    }
                }
            }
        }

        val selectedList = collections.firstOrNull { it.id == selectedCollectionId }
        val filteredBookmarks = filterBookmarks(bookmarks, selectedList)
        if (filteredBookmarks.isNotEmpty()) {
            item(key = "bookmarks-header") {
                SectionHeader(title = "Bookmarks")
            }
            // Keep one vertical scroll container; nested fixed-height grids clipped
            // large collections and magnified text.
            val columns = bookmarkColumns
            val rows = filteredBookmarks.chunked(columns)
            items(rows, key = { row -> "bookmark-row:${row.first().id}" }) { row ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    row.forEach { item ->
                        androidx.compose.runtime.key(item.id) {
                            Box(modifier = Modifier.weight(1f)) {
                                PosterCard(
                                    title = item.title,
                                    posterUrl = item.posterUrl,
                                    onClick = {
                                        navController.navigate(
                                            CinelabDestination.Detail.createRoute(
                                                item.providerName ?: "", item.providerUrl ?: ""
                                            )
                                        )
                                    },
                                    typeLabel = item.typeLabel,
                                    subtitle = item.subtitle,
                                )
                            }
                        }
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }

        if (!isLoading && !loadError && selectedList != null && filteredBookmarks.isEmpty()) {
            item(key = "empty-list") {
                EmptyState(title = "No titles in this list", description = "Add a title from its details page.")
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
        if (!isLoading && !loadError && selectedList == null && continueWatching.isEmpty() && bookmarks.isEmpty()) {
            item(key = "empty") {
                EmptyState(
                    title = "Your library is empty",
                    description = "Open any title and press \"Add to library\" — or just start playing something.",
                )
            }
        }
    }
}
