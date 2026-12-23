package com.cinelab.ui.screens.home

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.cinelab.ui.bridge.CinelabBridge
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
class HomeViewModel : ViewModel() {
    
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
     * - Uses bounded concurrency (5 parallel requests)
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
                
                val (rows, heroes) = withContext(Dispatchers.IO) {
                    CinelabBridge.loadHomeContentOptimized(context)
                }
                
                android.util.Log.d("HomeViewModel", "Loaded ${rows.size} rows, ${heroes.size} heroes")
                
                // Check if load returned empty results (possible silent failure)
                // If we have cached data and new data is empty, keep cached data
                if (rows.isEmpty() && heroes.isEmpty() && cachedData != null) {
                    android.util.Log.w("HomeViewModel", "Empty results, keeping cached data")
                    val (cachedRows, cachedHeroes) = cachedData!!
                    _homeState.value = HomeState.Success(
                        cachedRows, 
                        cachedHeroes, 
                        isRefreshing = false, 
                        error = "Failed to refresh, showing cached content"
                    )
                } else {
                    // Update cache with new data
                    cachedData = Pair(rows, heroes)
                    cacheTimestamp = System.currentTimeMillis()
                    
                    _homeState.value = HomeState.Success(rows, heroes, isRefreshing = false)
                }
            } catch (e: CancellationException) {
                throw e  // Propagate cancellation
            } catch (e: Exception) {
                android.util.Log.e("HomeViewModel", "Failed to load home content", e)
                
                // If we have cached data, keep showing it with error
                if (cachedData != null) {
                    val (rows, heroes) = cachedData!!
                    _homeState.value = HomeState.Success(rows, heroes, isRefreshing = false, error = e.message)
                } else {
                    _homeState.value = HomeState.Error(e.message ?: "Failed to load content")
                }
            }
        }
    }
    
    private fun refreshInBackground(context: Context) {
        if (loadJob?.isActive == true) return
        
        loadJob = viewModelScope.launch {
            try {
                val (rows, heroes) = withContext(Dispatchers.IO) {
                    CinelabBridge.loadHomeContentOptimized(context)
                }
                
                // Don't replace good cached data with empty results
                if (rows.isEmpty() && heroes.isEmpty() && cachedData != null) {
                    android.util.Log.w("HomeViewModel", "Background refresh returned empty, keeping cache")
                    // Keep existing cache, don't update
                } else {
                    // Update cache
                    cachedData = Pair(rows, heroes)
                    cacheTimestamp = System.currentTimeMillis()
                    
                    // Update state if still showing old data
                    val currentState = _homeState.value
                    if (currentState is HomeState.Success && !currentState.isRefreshing) {
                        _homeState.value = HomeState.Success(rows, heroes, isRefreshing = false)
                    }
                }
            } catch (e: CancellationException) {
                throw e  // Propagate cancellation
            } catch (e: Exception) {
                android.util.Log.w("HomeViewModel", "Background refresh failed", e)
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
    data class Success(
        val rows: List<HomeRow>,
        val heroes: List<HeroItem>,
        val isRefreshing: Boolean = false,
        val error: String? = null
    ) : HomeState()
    data class Error(val message: String) : HomeState()
}
