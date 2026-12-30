package com.cinelab.ui.screens.search

import android.content.Context
import androidx.compose.runtime.*
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.cinelab.ui.bridge.CinelabBridge
import com.cinelab.ui.components.PosterItem
import com.cinelab.ui.sources.*
import kotlinx.coroutines.*

internal fun interface SearchLoader {
    fun search(context: Context, query: String): kotlinx.coroutines.flow.Flow<CinelabBridge.SearchEvent>
}

internal fun interface SuggestionLoader { suspend fun search(query: String): List<PosterItem> }

/** Owned by the Search back-stack entry, not the screen's composition. */
internal class SearchViewModel(private val loader: SearchLoader = SearchLoader { context, query ->
    CinelabBridge.searchProvidersProgressively(context, query)
}, private val suggestionsLoader: SuggestionLoader = SuggestionLoader { query ->
    com.cinelab.ui.screens.explore.TmdbExploreRepository.fetch("search/multi", query = query)?.let {
        runCatching { com.cinelab.ui.screens.explore.parseExploreTitles(it, "all") }.getOrNull()
    }.orEmpty()
}, private val suggestionsEnabled: Boolean = com.lagradost.cloudstream3.BuildConfig.TMDB_API_KEY.isNotBlank()) : ViewModel() {
    fun saveQuery(history: SearchHistory): List<String> = history.add(query)
    fun dismissSuggestions() { suggestionJob?.cancel(); suggestions = emptyList() }

    var query by mutableStateOf("")
        private set
    var selectedFilter by mutableStateOf<String?>(null)
    var searchResults by mutableStateOf<List<PosterItem>>(emptyList())
        private set
    var resultGroups by mutableStateOf<List<SearchSourceGroup>>(emptyList())
        private set
    var isSearching by mutableStateOf(false)
        private set
    var hasSearched by mutableStateOf(false)
        private set
    var searchStatusMessage by mutableStateOf<String?>(null)
        private set
    var completedProviders by mutableIntStateOf(0)
        private set
    var totalProviders by mutableIntStateOf(0)
        private set
    var focusRequested = false
    var suggestions by mutableStateOf<List<PosterItem>>(emptyList())
        private set
    private var suggestionJob: Job? = null
    private var searchJob: Job? = null
    private var groupingJob: Job? = null

    fun selectSuggestion(context: Context, item: PosterItem, history: SearchHistory): List<String> {
        setQuery(context, item.title, force = true, immediate = true, suggest = false)
        return saveQuery(history)
    }

    fun setQuery(context: Context, value: String, force: Boolean = false, immediate: Boolean = false, suggest: Boolean = true) {
        if (!force && query == value) return
        query = value
        suggestionJob?.cancel()
        suggestions = emptyList()
        if (suggest && suggestionsEnabled && value.trim().length >= 2) {
            suggestionJob = viewModelScope.launch {
                delay(300)
                try {
                    val found = suggestionsLoader.search(value.trim())
                    ensureActive()
                    suggestions = found.take(6)
                } catch (e: CancellationException) { throw e } catch (_: Exception) { suggestions = emptyList() }
            }
        }
        searchJob?.cancel()
        groupingJob?.cancel()
        searchResults = emptyList()
        resultGroups = emptyList()
        searchStatusMessage = null
        completedProviders = 0
        totalProviders = 0
        hasSearched = value.trim().length >= if (immediate) 2 else 3
        isSearching = hasSearched
        if (!hasSearched) return
        val appContext = context.applicationContext
        searchJob = viewModelScope.launch {
            if (!immediate) delay(400)
            try {
                loader.search(appContext, value).collect { event ->
                    when (event) {
                        is CinelabBridge.SearchEvent.Progress -> {
                            updateResults(event.value.items, value)
                            completedProviders = event.value.completed
                            totalProviders = event.value.total
                        }
                        is CinelabBridge.SearchEvent.Finished -> {
                            when (val result = event.result) {
                                is CinelabBridge.SearchResult.Complete -> updateResults(result.items, value)
                                is CinelabBridge.SearchResult.Partial -> {
                                    updateResults(result.items, value)
                                    searchStatusMessage = "${result.failedProviderCount} provider(s) timed out or failed"
                                }
                                is CinelabBridge.SearchResult.DeadlineExceeded -> {
                                    updateResults(result.items, value)
                                    searchStatusMessage = "Search timed out — showing partial results"
                                }
                                is CinelabBridge.SearchResult.Error -> searchStatusMessage = result.message
                            }
                            isSearching = false
                        }
                    }
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { searchStatusMessage = "Search failed"; isSearching = false }
        }
    }

    private fun updateResults(items: List<PosterItem>, searchQuery: String) {
        searchResults = items
        groupingJob?.cancel()
        if (items.isEmpty()) { resultGroups = emptyList(); return }
        groupingJob = viewModelScope.launch {
            resultGroups = withContext(Dispatchers.Default) {
                val job = currentCoroutineContext()[Job]
                rankSearchResults(groupSearchResults(items) { job?.ensureActive() }, searchQuery)
            }
        }
    }
}
