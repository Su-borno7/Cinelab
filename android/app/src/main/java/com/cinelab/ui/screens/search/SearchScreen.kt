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
import com.cinelab.ui.components.*
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors
import com.cinelab.ui.theme.CinelabIcons
import com.cinelab.ui.sources.*
import kotlinx.coroutines.ensureActive

@Composable
fun SearchScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var selectedFilter by remember { mutableStateOf<String?>(null) }
    val focusRequester = remember { FocusRequester() }
    val historyStore = remember(context) { SearchHistory(context) }
    val healthStore = remember(context) { SourceHealthStore(context) }
    var history by remember(historyStore) { mutableStateOf(historyStore.entries()) }

    var searchResults by remember { mutableStateOf<List<PosterItem>>(emptyList()) }
    var resultGroups by remember { mutableStateOf<List<SearchSourceGroup>>(emptyList()) }
    LaunchedEffect(searchResults, query) {
        val snapshot = searchResults
        val currentQuery = query
        if (snapshot.isEmpty()) { resultGroups = emptyList(); return@LaunchedEffect }
        resultGroups = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
            val job = kotlinx.coroutines.currentCoroutineContext()[kotlinx.coroutines.Job]
            rankSearchResults(groupSearchResults(snapshot) { job?.ensureActive() }, currentQuery)
        }
    }
    var isSearching by remember { mutableStateOf(false) }
    var hasSearched by remember { mutableStateOf(false) }
    var searchStatusMessage by remember { mutableStateOf<String?>(null) }
    var completedProviders by remember { mutableIntStateOf(0) }
    var totalProviders by remember { mutableIntStateOf(0) }
    var retryKey by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) {
        focusRequester.requestFocus()
    }

    // The effect owns the search: a query change cancels both the debounce and
    // all provider children immediately, before the next debounce starts.
    LaunchedEffect(query, retryKey) {
        searchResults = emptyList()
        searchStatusMessage = null
        completedProviders = 0
        totalProviders = 0
        hasSearched = query.length >= 3
        isSearching = query.length >= 3
        if (query.length >= 3) {
            kotlinx.coroutines.delay(400)
            history = historyStore.add(query)
            try {
                CinelabBridge.searchProvidersProgressively(context, query).collect { event ->
                    when (event) {
                        is CinelabBridge.SearchEvent.Progress -> {
                            searchResults = event.value.items
                            completedProviders = event.value.completed
                            totalProviders = event.value.total
                        }
                        is CinelabBridge.SearchEvent.Finished -> {
                            when (val result = event.result) {
                                is CinelabBridge.SearchResult.Complete -> searchResults = result.items
                                is CinelabBridge.SearchResult.Partial -> {
                                    searchResults = result.items
                                    searchStatusMessage = "${result.failedProviderCount} provider(s) timed out or failed"
                                }
                                is CinelabBridge.SearchResult.DeadlineExceeded -> {
                                    searchResults = result.items
                                    searchStatusMessage = "Search timed out — showing partial results"
                                }
                                is CinelabBridge.SearchResult.Error -> searchStatusMessage = result.message
                            }
                            isSearching = false
                        }
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                searchStatusMessage = "Search failed"
                isSearching = false
            }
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
                query = ""
                searchResults = emptyList()
                hasSearched = false
                isSearching = false
            },
            focusRequester = focusRequester,
        )

        Spacer(Modifier.height(12.dp))

        if (query.isBlank() && history.isNotEmpty()) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Recent searches", modifier = Modifier.weight(1f), color = colors.text, fontWeight = FontWeight.Bold)
                TextButton(onClick = { history = historyStore.clear() }) { Text("Clear all") }
            }
            Column(Modifier.fillMaxWidth().heightIn(max = 240.dp).verticalScroll(rememberScrollState())) {
                history.forEach { entry ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Text(entry, modifier = Modifier.weight(1f).clickable { query = entry }.padding(12.dp),
                            color = colors.text, maxLines = 1)
                        IconButton(onClick = { history = historyStore.remove(entry) }) {
                            Icon(CinelabIcons.Close, contentDescription = "Remove $entry from history", tint = colors.textMuted)
                        }
                    }
                }
            }
        }

        // Filter chips
        if (hasSearched) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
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

        // Search status stays visible while results arrive.
        if (isSearching) {
            Text(
                text = if (totalProviders > 0) "Searching $completedProviders/$totalProviders providers…" else "Searching providers…",
                fontSize = 11.sp, color = colors.textFaint,
                modifier = Modifier.padding(vertical = 4.dp),
            )
        }
        if (hasSearched && !isSearching) {
            // Status message from provider failures/timeouts (if any)
            searchStatusMessage?.let { status ->
                Text(
                    text = status,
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
                    val cnt = if (mt != null) resultGroups.count { group -> val l = group.poster.typeLabel?.lowercase() ?: ""; mt.any { l.contains(it) } } else resultGroups.size
                    "$cnt results (filtered from ${resultGroups.size})"
                } else "${resultGroups.size} results",
                fontSize = 11.sp,
                color = colors.textFaint,
                letterSpacing = 0.3.sp,
                modifier = Modifier.padding(vertical = 4.dp),
            )
        }

        // Fade the placeholders into the first batch without animating layout.
        androidx.compose.animation.Crossfade(targetState = isSearching && searchResults.isEmpty(), label = "search-content") { loading ->
        if (loading) {
            val shimmer = rememberShimmerPhase()
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 128.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                items(8) { PosterSkeleton(shimmerPhase = shimmer) }
            }
        } else if (hasSearched && searchResults.isEmpty()) {
            // Distinguish between "no matches" and "all providers failed"
            val isProviderError = searchStatusMessage != null
            EmptyState(
                title = if (isProviderError) "Search failed" else "No results found",
                description = if (isProviderError)
                    "No results are available; one or more providers timed out or failed."
                else
                    "Try a different search term or check your extensions.",
                ctaText = if (isProviderError) "Retry" else null,
                onCta = if (isProviderError) ({ retryKey++ }) else null,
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
                    resultGroups.filter { group ->
                        val label = group.poster.typeLabel?.lowercase() ?: ""
                        matchTypes.any { label.contains(it) }
                    }
                } else resultGroups

                items(filtered, key = { it.key.preferenceKey() }) { group ->
                    val item = rankSources(group.sources, { it.providerName.orEmpty() }, healthStore::health,
                        healthStore.preferred(group.key)).first()
                    PosterCard(
                        title = group.poster.title,
                        posterUrl = group.poster.posterUrl ?: item.posterUrl,
                        onClick = {
                            navController.navigate(CinelabDestination.Detail.createRoute(
                                providerName = item.providerName.orEmpty(), providerUrl = item.providerUrl.orEmpty()))
                            navController.currentBackStackEntry?.savedStateHandle?.set(SOURCE_GROUP_STATE, group.toPayload())
                        },
                        typeLabel = group.poster.typeLabel,
                        sourcesCount = group.sourceCount,
                    )
                }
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
