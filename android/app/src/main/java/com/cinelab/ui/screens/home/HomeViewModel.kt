package com.cinelab.ui.screens.home

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.cinelab.ui.bridge.CinelabBridge
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlin.coroutines.cancellation.CancellationException

/**
 * ViewModel for HomeScreen that persists state across navigation
 * and provides intelligent caching with background refresh.
 */
fun interface HomeContentLoader {
    suspend fun load(context: Context, onProgress: ((Int, Int) -> Unit)?): CinelabBridge.HomeLoadResult

    suspend fun loadProgressively(
        context: Context,
        onPartial: (List<HomeRow>, List<HeroItem>) -> Unit,
    ): CinelabBridge.HomeLoadResult = load(context, null)
}

private val defaultHomeContentLoader = object : HomeContentLoader {
    override suspend fun load(context: Context, onProgress: ((Int, Int) -> Unit)?) =
        CinelabBridge.loadHomeContentOptimized(context, onProgress = onProgress)

    override suspend fun loadProgressively(context: Context, onPartial: (List<HomeRow>, List<HeroItem>) -> Unit) =
        CinelabBridge.loadHomeContentOptimized(context, onPartial = { rows, heroes, _, _ -> onPartial(rows, heroes) })
}

class HomeViewModel(
    private val loader: HomeContentLoader = defaultHomeContentLoader,
    private val ioDispatcher: CoroutineDispatcher = Dispatchers.IO,
) : ViewModel() {
    
    private val _homeState = MutableStateFlow<HomeState>(HomeState.Loading)
    val homeState: StateFlow<HomeState> = _homeState.asStateFlow()
    
    // Cache with 5-minute TTL
    private var cachedData: Pair<List<HomeRow>, List<HeroItem>>? = null
    private var cacheTimestamp: Long = 0
    private val CACHE_TTL_MS = 5 * 60 * 1000 // 5 minutes
    
    // Prevent duplicate in-flight requests
    private var loadJob: kotlinx.coroutines.Job? = null
    
    /**
     * Load home content with caching and progressive updates.
     * - Returns cached content immediately if available
     * - Refreshes in background if cache is stale
     * - Uses bounded concurrency and emits completed providers as they arrive
     */
    fun loadHomeContent(context: Context, forceRefresh: Boolean = false) {
        // Check cache first
        val now = System.currentTimeMillis()
        val cacheAge = now - cacheTimestamp
        val cacheValid = cachedData != null && cacheAge < CACHE_TTL_MS
        
        if (cacheValid && !forceRefresh) {
            // Return cached data immediately
            val (rows, heroes) = cachedData!!
            _homeState.value = HomeState.Success(rows, heroes, isRefreshing = false)
            
            // Refresh in background if cache is getting old (> 2 minutes)
            if (cacheAge > 2 * 60 * 1000) {
                refreshInBackground(context)
            }
            return
        }
        
        // Prevent duplicate requests
        if (loadJob?.isActive == true) {
            android.util.Log.d("HomeViewModel", "Load already in progress, skipping")
            return
        }
        
        // Show cached data while loading if available
        if (cachedData != null) {
            val (rows, heroes) = cachedData!!
            _homeState.value = HomeState.Success(rows, heroes, isRefreshing = true)
        } else {
            _homeState.value = HomeState.Loading
        }
        
        loadJob = viewModelScope.launch {
            try {
                android.util.Log.d("HomeViewModel", "Starting home content load...")
                
                val result = withContext(ioDispatcher) {
                    loader.loadProgressively(context) { rows, heroes ->
                        if (rows.isNotEmpty() || heroes.isNotEmpty()) {
                            _homeState.value = HomeState.Success(rows, heroes, isRefreshing = true)
                        }
                    }
                }
                
                when (result) {
                    is CinelabBridge.HomeLoadResult.Empty -> {
                        cachedData = null
                        cacheTimestamp = 0
                        _homeState.value = HomeState.Empty(result.reason)
                    }
                    is CinelabBridge.HomeLoadResult.Success -> {
                        android.util.Log.d("HomeViewModel", "Loaded ${result.rows.size} rows, ${result.heroes.size} heroes from ${result.providerCount} providers")
                        // Update cache with new data
                        cachedData = Pair(result.rows, result.heroes)
                        cacheTimestamp = System.currentTimeMillis()
                        _homeState.value = HomeState.Success(result.rows, result.heroes, isRefreshing = false)
                    }
                    is CinelabBridge.HomeLoadResult.Partial -> {
                        android.util.Log.w("HomeViewModel", "Partial load: ${result.completedProviders}/${result.totalProviders} providers, ${result.rows.size} rows")
                        // If we have cached data and partial results are worse, keep cache
                        if (result.rows.isEmpty() && cachedData != null) {
                            val (cachedRows, cachedHeroes) = cachedData!!
                            _homeState.value = HomeState.Success(
                                cachedRows,
                                cachedHeroes,
                                isRefreshing = false,
                                error = "Partial load failed, showing cached: ${result.error}"
                            )
                        } else {
                            // Update cache with partial data
                            cachedData = Pair(result.rows, result.heroes)
                            cacheTimestamp = System.currentTimeMillis()
                            _homeState.value = HomeState.Success(
                                result.rows,
                                result.heroes,
                                isRefreshing = false,
                                error = "Loaded ${result.completedProviders}/${result.totalProviders} providers: ${result.error}"
                            )
                        }
                    }
                    is CinelabBridge.HomeLoadResult.Failure -> {
                        android.util.Log.e("HomeViewModel", "Load failed: ${result.error}")
                        // If we have cached data, keep showing it with error
                        if (cachedData != null) {
                            val (rows, heroes) = cachedData!!
                            _homeState.value = HomeState.Success(rows, heroes, isRefreshing = false, error = "Load failed, showing cached: ${result.error}")
                        } else {
                            _homeState.value = HomeState.Error(result.error)
                        }
                    }
                }
            } catch (e: CancellationException) {
                throw e  // Propagate cancellation
            } catch (e: Exception) {
                val sanitizedMessage = e.message?.replace(Regex("https?://[^\\s]+"), "[URL_REDACTED]") ?: "Unknown error"
                android.util.Log.e("HomeViewModel", "Failed to load home content: $sanitizedMessage")
                
                // If we have cached data, keep showing it with error
                if (cachedData != null) {
                    val (rows, heroes) = cachedData!!
                    _homeState.value = HomeState.Success(rows, heroes, isRefreshing = false, error = "Failed to refresh content")
                } else {
                    _homeState.value = HomeState.Error("Failed to load content. Please try again.")
                }
            }
        }
    }
    
    private fun refreshInBackground(context: Context) {
        if (loadJob?.isActive == true) return
        
        loadJob = viewModelScope.launch {
            try {
                val result = withContext(ioDispatcher) {
                    loader.load(context, null)
                }
                
                when (result) {
                    is CinelabBridge.HomeLoadResult.Empty -> {
                        cachedData = null
                        cacheTimestamp = 0
                        _homeState.value = HomeState.Empty(result.reason)
                    }
                    is CinelabBridge.HomeLoadResult.Success -> {
                        android.util.Log.d("HomeViewModel", "Background refresh succeeded: ${result.rows.size} rows")
                        // Update cache
                        cachedData = Pair(result.rows, result.heroes)
                        cacheTimestamp = System.currentTimeMillis()
                        
                        // Update state if still showing old data
                        val currentState = _homeState.value
                        if (currentState is HomeState.Success && !currentState.isRefreshing) {
                            _homeState.value = HomeState.Success(result.rows, result.heroes, isRefreshing = false)
                        }
                    }
                    is CinelabBridge.HomeLoadResult.Partial -> {
                        android.util.Log.w("HomeViewModel", "Background refresh partial: ${result.completedProviders}/${result.totalProviders}")
                        // Don't replace good cached data with worse partial results
                        if (result.rows.isEmpty() && cachedData != null) {
                            android.util.Log.w("HomeViewModel", "Partial refresh returned empty, keeping cache")
                        } else {
                            // Update cache with partial data
                            cachedData = Pair(result.rows, result.heroes)
                            cacheTimestamp = System.currentTimeMillis()
                            
                            val currentState = _homeState.value
                            if (currentState is HomeState.Success && !currentState.isRefreshing) {
                                _homeState.value = HomeState.Success(
                                    result.rows,
                                    result.heroes,
                                    isRefreshing = false,
                                    error = "Partial refresh: ${result.error}"
                                )
                            }
                        }
                    }
                    is CinelabBridge.HomeLoadResult.Failure -> {
                        android.util.Log.w("HomeViewModel", "Background refresh failed: ${result.error}")
                        // Keep showing cached data, don't update cache
                    }
                }
            } catch (e: CancellationException) {
                throw e  // Propagate cancellation
            } catch (e: Exception) {
                val sanitizedMessage = e.message?.replace(Regex("https?://[^\\s]+"), "[URL_REDACTED]") ?: "Unknown error"
                android.util.Log.w("HomeViewModel", "Background refresh failed: $sanitizedMessage")
                // Keep showing cached data
            }
        }
    }
    
    /**
     * Invalidate cache and force fresh load on next request.
     * Call this when extensions or provider settings change.
     */
    fun invalidateCache() {
        cachedData = null
        cacheTimestamp = 0
        loadJob?.cancel()
    }
    
    override fun onCleared() {
        super.onCleared()
        loadJob?.cancel()
    }
}

sealed class HomeState {
    object Loading : HomeState()
    data class Empty(val reason: CinelabBridge.HomeLoadResult.EmptyReason) : HomeState()
    data class Success(
        val rows: List<HomeRow>,
        val heroes: List<HeroItem>,
        val isRefreshing: Boolean = false,
        val error: String? = null
    ) : HomeState()
    data class Error(val message: String) : HomeState()
}
