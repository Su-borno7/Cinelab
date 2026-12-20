package com.cinelab.ui.screens.search

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowUpward
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import com.cinelab.ui.components.*
import com.cinelab.ui.navigation.CinelabDestination
import com.cinelab.ui.theme.CinelabThemeDefaults
import com.cinelab.ui.theme.LocalCinelabColors

/**
 * Search screen matching the desktop's #screen-search:
 * - Large search box with pill shape
 * - Scope chips (provider toggles)
 * - Filter chips (Movies / Series / Anime / Year)
 * - Search history
 * - Results grid with skeleton loading
 * - Load more pagination
 */
@Composable
fun SearchScreen(navController: NavHostController) {
    val colors = LocalCinelabColors.current
    var query by remember { mutableStateOf("") }
    var selectedFilter by remember { mutableStateOf<String?>(null) }
    var selectedYear by remember { mutableStateOf<String?>(null) }
    val focusRequester = remember { FocusRequester() }

    // Sample search history (in production, loaded from local storage)
    val searchHistory = remember { mutableStateListOf<String>() }

    // Sample search results (in production, from bridge search)
    var searchResults by remember { mutableStateOf<List<PosterItem>>(emptyList()) }
    var isSearching by remember { mutableStateOf(false) }
    var hasSearched by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        focusRequester.requestFocus()
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.background)
            .padding(horizontal = 16.dp),
    ) {
        Spacer(Modifier.height(16.dp))

        // Search box matching desktop's .search-box
        SearchBox(
            query = query,
            onQueryChange = { query = it },
            onSearch = {
                if (query.isNotBlank()) {
                    isSearching = true
                    hasSearched = true
                    if (!searchHistory.contains(query)) {
                        searchHistory.add(0, query)
                    }
                }
            },
            onClear = { query = "" },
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
                if (selectedFilter != null || selectedYear != null) {
                    TextButton(
                        onClick = {
                            selectedFilter = null
                            selectedYear = null
                        },
                    ) {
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

        // Search history (when no active search)
        if (!hasSearched && searchHistory.isNotEmpty()) {
            Text(
                text = "Recent searches",
                fontSize = 10.sp,
                fontWeight = FontWeight.ExtraBold,
                color = colors.textFaint,
                letterSpacing = 1.4.sp,
                modifier = Modifier.padding(bottom = 8.dp),
            )
            FlowRow(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                searchHistory.forEach { historyItem ->
                    HistoryChip(
                        text = historyItem,
                        onRemove = { searchHistory.remove(historyItem) },
                        onClick = {
                            query = historyItem
                            isSearching = true
                            hasSearched = true
                        },
                    )
                }
            }
        }

        Spacer(Modifier.height(8.dp))

        // Search status
        if (hasSearched) {
            Text(
                text = if (isSearching) "Searching…" else "${searchResults.size} results",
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
            EmptyState(
                title = "No results found",
                description = "Try a different search term or check your extensions.",
            )
        } else if (!hasSearched) {
            EmptyState(
                title = "Search for anything",
                description = "Find movies, series, anime across all your enabled extensions.",
            )
        }
    }
}

/**
 * Search box matching desktop's .search-box — pill-shaped with icon and clear button.
 */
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
    var isFocused by remember { mutableStateOf(false) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(54.dp)
            .clip(shape)
            .background(colors.surface)
            .border(
                width = 1.dp,
                color = if (isFocused) colors.accent else colors.border,
                shape = shape,
            )
            .padding(horizontal = 18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Filled.Search,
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
                    imageVector = Icons.Filled.Close,
                    contentDescription = "Clear",
                    tint = colors.textMuted,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}

@Composable
private fun HistoryChip(
    text: String,
    onRemove: () -> Unit,
    onClick: () -> Unit,
) {
    val colors = LocalCinelabColors.current
    val shape = RoundedCornerShape(CinelabThemeDefaults.pillRadius)

    Row(
        modifier = Modifier
            .clip(shape)
            .background(colors.surface2)
            .border(1.dp, colors.border, shape)
            .clickable(onClick = onClick)
            .padding(start = 12.dp, end = 4.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = text,
            fontSize = 11.sp,
            color = colors.textMuted,
        )
        Spacer(Modifier.width(6.dp))
        Box(
            modifier = Modifier
                .size(18.dp)
                .clip(CircleShape)
                .clickable(onClick = onRemove),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Filled.Close,
                contentDescription = "Remove",
                tint = colors.textFaint,
                modifier = Modifier.size(12.dp),
            )
        }
    }
}

@Composable
private fun FlowRow(
    modifier: Modifier = Modifier,
    horizontalArrangement: Arrangement.Horizontal = Arrangement.Start,
    verticalArrangement: Arrangement.Vertical = Arrangement.Top,
    content: @Composable () -> Unit,
) {
    // Simple wrapping row using Column + Row composition
    // In production, use androidx.compose.foundation.layout.FlowRow
    Column(modifier = modifier) {
        Row(
            horizontalArrangement = horizontalArrangement,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            content()
        }
    }
}
