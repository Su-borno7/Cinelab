package com.cinelab.ui.screens.search

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.navigation.CinelabDestination
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope
import com.cinelab.ui.components.*
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import com.cinelab.ui.theme.CinelabIcons

@Composable
fun SearchScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var selectedFilter by remember { mutableStateOf<String?>(null) }
    val focusRequester = remember { FocusRequester() }

    var searchResults by remember { mutableStateOf<List<PosterItem>>(emptyList()) }
    var isSearching by remember { mutableStateOf(false) }
    var hasSearched by remember { mutableStateOf(false) }
    var searchStatusMessage by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    var searchJob by remember { mutableStateOf<kotlinx.coroutines.Job?>(null) }

    LaunchedEffect(Unit) {
        focusRequester.requestFocus()
    }

    // Debounced auto-search: waits 400ms after the user stops typing
    LaunchedEffect(query) {
        if (query.length >= 3) {
            kotlinx.coroutines.delay(400)
            isSearching = true
            hasSearched = true
            searchStatusMessage = null
            searchJob?.cancel()
            searchJob = scope.launch(kotlinx.coroutines.Dispatchers.IO) {
                try {
                    val result = CinelabBridge.searchAllProviders(context, query)
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                        when (result) {
                            is CinelabBridge.SearchResult.Complete -> {
                                searchResults = result.items
                                searchStatusMessage = null
                            }
                            is CinelabBridge.SearchResult.Partial -> {
                                searchResults = result.items
                                searchStatusMessage = "${result.failedProviderCount} provider(s) timed out or failed"
                            }
                            is CinelabBridge.SearchResult.DeadlineExceeded -> {
                                searchResults = result.items
                                searchStatusMessage = "Search timed out — showing partial results"
                            }
                            is CinelabBridge.SearchResult.Error -> {
                                searchResults = emptyList()
                                searchStatusMessage = result.message
                            }
                        }
                        isSearching = false
                    }
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e // Propagate cancellation — don't swallow it
                } catch (e: Exception) {
                    android.util.Log.w("SearchScreen", "Search failed: ${e.message}")
                    kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Main) {
                        searchResults = emptyList()
                        searchStatusMessage = "Search failed"
                        isSearching = false
                    }
                }
            }
        } else if (query.isEmpty()) {
            searchJob?.cancel()
            searchResults = emptyList()
            hasSearched = false
            isSearching = false
            searchStatusMessage = null
        }
        // When query is shortened (1-2 chars), clear old results
        else if (query.length in 1..2) {
            searchJob?.cancel()
            searchResults = emptyList()
            isSearching = false
            searchStatusMessage = null
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
            .padding(horizontal = 16.dp),
    ) {
        Spacer(Modifier.height(16.dp))

        // Search box
        SearchBox(
            query = query,
            onQueryChange = { query = it },
            onSearch = {
                // No-op: search is already triggered by LaunchedEffect debouncer.
                // This prevents duplicate searches when user presses Enter.
            },
            onClear = {
                searchJob?.cancel()  // Cancel in-flight search to prevent stale results
                query = ""
                searchResults = emptyList()
                hasSearched = false
                isSearching = false
            },
            focusRequester = focusRequester,
        )

        Spacer(Modifier.height(12.dp))

        // Filter chips
        if (hasSearched) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    text = "Filter",
                    fontSize = 10.sp,
                    fontWeight = FontWeight.ExtraBold,
                    color = colors.textFaint,
                    letterSpacing = 1.5.sp,
                    modifier = Modifier.align(Alignment.CenterVertically),
                )
                listOf("Movies", "Series", "Anime").forEach { filter ->
                    FilterChip(
                        label = filter,
                        selected = selectedFilter == filter,
                        onClick = {
                            selectedFilter = if (selectedFilter == filter) null else filter
                        },
                    )
                }
                if (selectedFilter != null) {
                    TextButton(onClick = { selectedFilter = null }) {
                        Text(
                            text = "Clear filters",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.Bold,
                            color = colors.accent,
                        )
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }

        // Search status
        if (hasSearched && !isSearching) {
            // Status message from provider failures/timeouts (if any)
            if (searchStatusMessage != null) {
                Text(
                    text = searchStatusMessage!!,
                    fontSize = 11.sp,
                    color = if (searchResults.isEmpty()) colors.danger else colors.textFaint,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 0.3.sp,
                    modifier = Modifier.padding(vertical = 4.dp),
                )
            }
            Text(
                text = if (selectedFilter != null) {
                    val fMap = mapOf("Movies" to setOf("movie"), "Series" to setOf("tvseries", "series"), "Anime" to setOf("anime"))
                    val mt = fMap[selectedFilter]
                    val cnt = if (mt != null) searchResults.count { item -> val l = item.typeLabel?.lowercase() ?: ""; mt.any { l.contains(it) } } else searchResults.size
                    "$cnt results (filtered from ${searchResults.size})"
                } else "${searchResults.size} results",
                fontSize = 11.sp,
                color = colors.textFaint,
                letterSpacing = 0.3.sp,
                modifier = Modifier.padding(vertical = 4.dp),
            )
        }

        // Results grid or loading skeletons
        if (isSearching) {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 128.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                items(8) { PosterSkeleton() }
            }
        } else if (hasSearched && searchResults.isEmpty()) {
            // Distinguish between "no matches" and "all providers failed"
            val isProviderError = searchStatusMessage != null
            EmptyState(
                title = if (isProviderError) "Search failed" else "No results found",
                description = if (isProviderError)
                    "All providers timed out or returned errors. Check your connection and extensions."
                else
                    "Try a different search term or check your extensions.",
            )
        } else if (!hasSearched) {
            EmptyState(
                title = "Search for anything",
                description = "Find movies, series, anime across all your enabled extensions.",
            )
        } else {
            // Results
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 128.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                val currentFilter = selectedFilter
                val filterTypeMap = mapOf(
                    "Movies" to setOf("movie"),
                    "Series" to setOf("tvseries", "series"),
                    "Anime" to setOf("anime"),
                )
                val matchTypes = filterTypeMap[currentFilter]
                val filtered = if (matchTypes != null) {
                    searchResults.filter { item ->
                        val label = item.typeLabel?.lowercase() ?: ""
                        matchTypes.any { label.contains(it) }
                    }
                } else searchResults

                items(filtered, key = { it.id }) { item ->
                    PosterCard(
                        title = item.title,
                        posterUrl = item.posterUrl,
                        onClick = {
                            navController.navigate(
                                CinelabDestination.Detail.createRoute(
                                    providerName = item.providerName ?: "",
                                    providerUrl = item.providerUrl ?: ""
                                )
                            )
                        },
                        typeLabel = item.typeLabel,
                    )
                }
            }
        }
    }
}

@Composable
private fun SearchBox(
    query: String,
    onQueryChange: (String) -> Unit,
    onSearch: () -> Unit,
    onClear: () -> Unit,
    focusRequester: FocusRequester,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.pillRadius)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(54.dp)
            .clip(shape)
            .background(colors.surface)
            .border(1.dp, colors.border, shape)
            .padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = CinelabIcons.Search,
            contentDescription = null,
            tint = colors.textFaint,
            modifier = Modifier.size(20.dp),
        )
        Spacer(Modifier.width(12.dp))
        TextField(
            value = query,
            onValueChange = onQueryChange,
            placeholder = {
                Text(
                    text = "Search movies, series, anime…",
                    color = colors.textFaint,
                    fontSize = 15.sp,
                )
            },
            singleLine = true,
            colors = TextFieldDefaults.colors(
                focusedContainerColor = Color.Transparent,
                unfocusedContainerColor = Color.Transparent,
                focusedIndicatorColor = Color.Transparent,
                unfocusedIndicatorColor = Color.Transparent,
                focusedTextColor = colors.text,
                unfocusedTextColor = colors.text,
                cursorColor = colors.accent,
            ),
            textStyle = LocalTextStyle.current.copy(fontSize = 15.sp),
            modifier = Modifier
                .weight(1f)
                .focusRequester(focusRequester),
        )
        if (query.isNotEmpty()) {
            IconButton(onClick = onClear) {
                Icon(
                    imageVector = CinelabIcons.Close,
                    contentDescription = "Clear",
                    tint = colors.textMuted,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}
