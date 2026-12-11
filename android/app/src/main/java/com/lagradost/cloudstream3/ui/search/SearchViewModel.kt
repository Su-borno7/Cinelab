package com.lagradost.cloudstream3.ui.search

import androidx.lifecycle.LiveData
import androidx.lifecycle.MutableLiveData
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.lagradost.cloudstream3.APIHolder.apis
import com.lagradost.cloudstream3.CloudStreamApp.Companion.getKey
import com.lagradost.cloudstream3.CloudStreamApp.Companion.getKeys
import com.lagradost.cloudstream3.CloudStreamApp.Companion.setKey
import com.lagradost.cloudstream3.HomePageList
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.amap
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.mvvm.debugAssert
import com.lagradost.cloudstream3.mvvm.debugWarning
import com.lagradost.cloudstream3.mvvm.launchSafe
import com.lagradost.cloudstream3.ui.APIRepository
import com.lagradost.cloudstream3.ui.home.HomeViewModel
import com.lagradost.cloudstream3.utils.Coroutines.ioSafe
import com.lagradost.cloudstream3.utils.DataStoreHelper.currentAccount
import com.lagradost.cloudstream3.utils.BanglishTransliterator
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext


data class ExpandableSearchList(
    var list: List<SearchResponse>, var currentPage: Int, var hasNext: Boolean,
)

const val SEARCH_HISTORY_KEY = "search_history"

/**
 * Identity (and visible title) of the single unified results row that replaces
 * the per-repository grids. Shared so the view model can recognize the row when
 * its expand callback fires.
 */
const val UNIFIED_ROW_NAME = "Results"

class SearchViewModel : ViewModel() {
    private val _searchResponse: MutableLiveData<Resource<ExpandableSearchList>> =
        MutableLiveData()
    val searchResponse: LiveData<Resource<ExpandableSearchList>> get() = _searchResponse

    private val _unifiedSearch: MutableLiveData<ExpandableSearchList> = MutableLiveData()
    /** Deduplicated, merged results across all repositories (each title only once). */
    val unifiedSearch: LiveData<ExpandableSearchList> get() = _unifiedSearch

    private var finishedCounter = 0
    private val _searchFinished: MutableLiveData<Int> = MutableLiveData(0)
    /**
     * Bumped exactly once per search generation, after every provider call in
     * that generation has settled (or when the search is cancelled/cleared).
     * Observers use this — not [searchResponse] posts — to decide that "zero
     * results" is final and the empty state may be shown.
     */
    val searchFinished: LiveData<Int> get() = _searchFinished

    private val _currentSearch: MutableLiveData<Map<String, ExpandableSearchList>> =
        MutableLiveData()
    val currentSearch: LiveData<Map<String, ExpandableSearchList>> get() = _currentSearch

    private val _currentHistory: MutableLiveData<List<SearchHistoryItem>> = MutableLiveData()
    val currentHistory: LiveData<List<SearchHistoryItem>> get() = _currentHistory

    private val _searchSuggestions: MutableLiveData<List<String>> = MutableLiveData()
    val searchSuggestions: LiveData<List<String>> get() = _searchSuggestions

    private var suggestionJob: Job? = null

    private var repos = apis.withLock { apis.map { APIRepository(it) } }

    /**
     * Guards [expandableSearches] (and the [ExpandableSearchList] values inside it).
     * Repository searches complete on parallel IO threads and all of them read/write
     * this map via [unifiedListLocked] while results stream in.
     */
    private val expandableSearchesLock = Any()

    private fun postSearchFinished() {
        finishedCounter += 1
        _searchFinished.postValue(finishedCounter)
    }

    fun clearSearch() {
        val empty = ExpandableSearchList(emptyList(), 0, false)
        _searchResponse.postValue(Resource.Success(empty))
        _unifiedSearch.postValue(empty)
        _currentSearch.postValue(emptyMap())
        synchronized(expandableSearchesLock) {
            expandableSearches.clear()
        }
        postSearchFinished()
    }

    var lastQuery: String? = null

    /** Save which providers can searched again and which search result page they are on.
     * Maps provider name to search list.
     * @see [HomeViewModel.expandable] */
    private val expandableSearches: MutableMap<String, ExpandableSearchList> = mutableMapOf()

    private var currentSearchIndex = 0
    private var onGoingSearch: Job? = null

    fun reloadRepos() {
        repos = apis.withLock { apis.map { APIRepository(it) } }
    }

    fun searchAndCancel(
        query: String,
        providersActive: Set<String> = setOf(),
        ignoreSettings: Boolean = false,
        isQuickSearch: Boolean = false,
    ) {
        currentSearchIndex++
        onGoingSearch?.cancel()
        onGoingSearch = search(query, providersActive, ignoreSettings, isQuickSearch)
    }

    fun updateHistory() = ioSafe {
        val items = getKeys("$currentAccount/$SEARCH_HISTORY_KEY")?.mapNotNull {
            getKey<SearchHistoryItem>(it)
        }?.sortedByDescending { it.searchedAt } ?: emptyList()
        _currentHistory.postValue(items)
    }

    /**
     * Fetches search suggestions with debouncing.
     * Waits 300ms before making the API call to avoid too many requests.
     * 
     * @param query The search query to get suggestions for
     */
    fun fetchSuggestions(query: String) {
        suggestionJob?.cancel()
        
        if (query.isBlank() || query.length < 2) {
            _searchSuggestions.postValue(emptyList())
            return
        }
        
        suggestionJob = ioSafe {
            delay(300) // Debounce
            val trimmed = query.trim()
            // Local source first: the user's own search history matches work offline
            // and without a TMDB key, so the suggestion row is never empty just
            // because the network or the key is missing.
            val local = runCatching {
                getKeys("$currentAccount/$SEARCH_HISTORY_KEY").orEmpty()
                    .mapNotNull { key -> getKey<SearchHistoryItem>(key) }
            }.getOrDefault(emptyList())
            val banglish = runCatching {
                BanglishTransliterator.transliterate(trimmed)
                    ?.let { BanglishTransliterator.suggestionLabel(it) }
            }.getOrNull()
            val remote = SearchSuggestionApi.getSuggestions(trimmed)
            // If nothing matches (no TMDB key, no history hit, no banglish token),
            // still offer the user's recent searches rather than an empty row.
            val suggestions = SuggestionMerge.merge(
                banglish = banglish,
                local = SuggestionMerge.localSuggestions(local, trimmed),
                remote = remote,
            ).ifEmpty { SuggestionMerge.recentHistory(local) }
            _searchSuggestions.postValue(suggestions)
        }
    }

    /**
     * Clears the current search suggestions.
     */
    fun clearSuggestions() {
        suggestionJob?.cancel()
        _searchSuggestions.postValue(emptyList())
    }

    private val lock: MutableSet<String> = java.util.Collections.synchronizedSet(mutableSetOf())

    // ExpandableHomepageList because the home adapter is reused in the search fragment
    suspend fun expandAndReturn(name: String): HomeViewModel.ExpandableHomepageList? {
        // Atomic check-and-add; two scrolls can no longer start the same page fetch
        if (!lock.add(name)) return null
        val generation = currentSearchIndex
        val query = lastQuery ?: run { lock -= name; return null }
        val repo = repos.find { it.name == name } ?: run { lock -= name; return null }
        try {
            // Read the pre-fetch state without holding the lock across the suspend call
            val preNextPage: Int? = synchronized(expandableSearchesLock) {
                val current = expandableSearches[name] ?: return@synchronized null
                debugAssert({ !current.hasNext }) {
                    "Expand called when not needed"
                }
                current.currentPage + 1
            }
            if (preNextPage == null) return null

            val next = repo.search(query, preNextPage)

            synchronized(expandableSearchesLock) {
                if (generation != currentSearchIndex) {
                    // A newer search started while this fetch was in flight; these are
                    // page-N results for the OLD query and must not pollute the new one.
                    return@synchronized
                }
                val current = expandableSearches[name]
                if (current != null) {
                    if (next is Resource.Success) {
                        val nextValue = next.value

                        debugWarning({ nextValue.items.any { outer -> current.list.any { it.url == outer.url } } }) {
                            "Expanded search contained an item that was previously already in the list.\nQuery = $query, ${nextValue.items} = ${current.list}"
                        }

                        // just to be sure we are not adding the same shit for some reason
                        // Avoids weird behavior in the recyclerview by recreating the list
                        expandableSearches[name] = ExpandableSearchList(
                            (current.list + nextValue.items).distinctBy { it.url },
                            preNextPage,
                            nextValue.hasNext,
                        )
                    } else {
                        expandableSearches[name] = ExpandableSearchList(current.list, current.currentPage, false)
                    }
                } else {
                    debugWarning {
                        "Expanded an item not in search load named $name, current list is ${expandableSearches.keys}"
                    }
                }

                _currentSearch.postValue(LinkedHashMap(expandableSearches))
            }
            if (generation != currentSearchIndex) return null
            postUnified()

            val item = synchronized(expandableSearchesLock) { expandableSearches[name] } ?: return null
            return HomeViewModel.ExpandableHomepageList(
                HomePageList(name, item.list),
                item.currentPage,
                item.hasNext
            )
        } finally {
            lock -= name
        }
    }

    /**
     * Trailing-edge debounce for merged-grid posts. While providers stream results
     * in, each completion would otherwise re-normalize the whole list, re-run the
     * relevance rank and post three LiveData updates, then re-bind the unified row —
     * N providers means N full re-renders per search. The view model instead merges
     * them into at most one refresh per [delayMs] window; the final post after the
     * fan-out loop (and [expandUnified]) stays immediate.
     */
    private var unifiedDebounceJob: Job? = null

    private fun postUnifiedDebounced(delayMs: Long = 150L) {
        unifiedDebounceJob?.cancel()
        unifiedDebounceJob = viewModelScope.launchSafe {
            delay(delayMs)
            postUnified()
        }
    }

    /** Lock snapshot of the merged, deduplicated list; hasNext is true while any provider has another page. */
    private fun unifiedListLocked(): ExpandableSearchList =
        synchronized(expandableSearchesLock) {
            ExpandableSearchList(
                SearchUnifier.unify(expandableSearches.values.flatMap { it.list }, lastQuery),
                1,
                expandableSearches.values.any { it.hasNext },
            )
        }

    /**
     * Posts the merged list to both [searchResponse] (single grid)
     * and [unifiedSearch] (advanced master grid).
     */
    private fun postUnified(): ExpandableSearchList {
        unifiedDebounceJob?.cancel()
        val combined = unifiedListLocked()
        _searchResponse.postValue(Resource.Success(combined))
        _unifiedSearch.postValue(combined)
        return combined
    }

    /**
     * Expands every provider row that still has a next page and merges the result
     * into the unified grid. Used when the user scrolls the "Results" row to the end.
     */
    suspend fun expandUnified(): HomeViewModel.ExpandableHomepageList? {
        // Atomic check-and-add; two scrolls can no longer start the same page fetch
        if (!lock.add(UNIFIED_ROW_NAME)) return null
        val generation = currentSearchIndex
        val query = lastQuery ?: run { lock -= UNIFIED_ROW_NAME; return null }
        val targets = synchronized(expandableSearchesLock) {
            expandableSearches.filter { it.value.hasNext }.map { it.key }
        }
        if (targets.isEmpty()) {
            lock -= UNIFIED_ROW_NAME
            return null
        }

        try {
            targets.amap { name ->
                val repo = repos.find { it.name == name } ?: return@amap
                val current = synchronized(expandableSearchesLock) { expandableSearches[name] }
                    ?: return@amap
                if (!current.hasNext) return@amap

                val nextPage = current.currentPage + 1
                val next = repo.search(query, nextPage)
                synchronized(expandableSearchesLock) {
                    if (generation != currentSearchIndex) {
                        // A newer search started while this fetch was in flight; these are
                        // page-N results for the OLD query and must not pollute the new one.
                        return@synchronized
                    }
                    val now = expandableSearches[name] ?: return@synchronized
                    if (next is Resource.Success) {
                        val nextValue = next.value
                        expandableSearches[name] = ExpandableSearchList(
                            (now.list + nextValue.items).distinctBy { it.url },
                            nextPage,
                            nextValue.hasNext,
                        )
                    } else {
                        // Provider failed or has no more pages: stop offering "load more"
                        expandableSearches[name] = ExpandableSearchList(now.list, now.currentPage, false)
                    }
                }
            }
        } finally {
            lock -= UNIFIED_ROW_NAME
        }

        if (generation != currentSearchIndex) return null

        synchronized(expandableSearchesLock) {
            if (generation == currentSearchIndex) {
                _currentSearch.postValue(LinkedHashMap(expandableSearches))
            }
        }
        val combined = postUnified()
        return HomeViewModel.ExpandableHomepageList(
            HomePageList(UNIFIED_ROW_NAME, combined.list),
            combined.currentPage,
            combined.hasNext,
        )
    }

    private fun search(
        query: String,
        providersActive: Set<String>,
        ignoreSettings: Boolean = false,
        isQuickSearch: Boolean = false,
    ) =
        viewModelScope.launchSafe {
            val currentIndex = currentSearchIndex
            if (query.length <= 1) {
                clearSearch()
                return@launchSafe
            }

            if (!isQuickSearch) {
                val key = query.hashCode().toString()
                setKey(
                    "$currentAccount/$SEARCH_HISTORY_KEY",
                    key,
                    SearchHistoryItem(
                        searchedAt = System.currentTimeMillis(),
                        searchText = query,
                        type = emptyList(), // TODO implement tv type
                        key = key,
                    )
                )
            }

            _searchResponse.postValue(Resource.Loading())
            _currentSearch.postValue(emptyMap())
            // Clear the unified grid too so stale results from the previous query
            // don't linger while the new search warms up
            _unifiedSearch.postValue(ExpandableSearchList(emptyList(), 0, false))
            synchronized(expandableSearchesLock) {
                expandableSearches.clear()
            }

            lastQuery = query

            withContext(Dispatchers.IO) { // This interrupts UI otherwise
                repos.filter { a ->
                    (ignoreSettings || (providersActive.isEmpty() || providersActive.contains(a.name))) && (!isQuickSearch || a.hasQuickSearch)
                }.amap { a -> // Parallel
                    val search = if (isQuickSearch) a.quickSearch(query) else a.search(query, 1)
                    if (currentSearchIndex != currentIndex) return@amap
                    if (search is Resource.Success) {
                        val searchValue = search.value
                        synchronized(expandableSearchesLock) {
                            expandableSearches[a.name] =
                                ExpandableSearchList(searchValue.items, 1, searchValue.hasNext)
                        }
                        // refresh the unified grid incrementally as repositories return,
                        // debounced so a burst of completions coalesces into one refresh
                        postUnifiedDebounced()
                    }

                    synchronized(expandableSearchesLock) {
                        _currentSearch.postValue(LinkedHashMap(expandableSearches))
                    }
                }

                if (currentSearchIndex != currentIndex) return@withContext // this should prevent rewrite of existing data bug

                synchronized(expandableSearchesLock) {
                    _currentSearch.postValue(LinkedHashMap(expandableSearches))
                }
                // immediate final flush; supersedes any pending debounced refresh
                postUnified()
                postSearchFinished()
            }
        }
}
