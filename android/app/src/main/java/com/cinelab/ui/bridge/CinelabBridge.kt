package com.cinelab.ui.bridge

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.HomePageList
import com.lagradost.cloudstream3.AnimeLoadResponse
import com.lagradost.cloudstream3.LoadResponse
import com.lagradost.cloudstream3.LoadResponse.Companion.getImdbId
import com.lagradost.cloudstream3.LoadResponse.Companion.getTMDbId
import com.lagradost.cloudstream3.LoadResponse.Companion.getMalId
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.TvSeriesLoadResponse
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.ui.APIRepository
import com.cinelab.ui.components.PosterItem
import com.cinelab.ui.screens.home.HeroItem
import com.cinelab.ui.screens.home.HomeRow
import com.cinelab.ui.screens.detail.ActorData as DetailActorData
import com.cinelab.ui.screens.detail.DetailData
import com.cinelab.ui.screens.detail.EpisodeData
import com.cinelab.ui.screens.detail.SeasonData
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.cancellation.CancellationException

/**
 * Bridge between the new Compose UI and the existing CloudStream3 backend.
 */
// These hosts are known to demand an interactive WebView challenge in background search.
internal fun isInteractiveSearchHost(url: String): Boolean = try {
    val host = java.net.URI(url).host?.lowercase(java.util.Locale.ROOT).orEmpty()
    host == "nepu.io" || host.endsWith(".nepu.io")
} catch (_: Exception) { false }

object CinelabBridge {

    // ═══════════ Home ═══════════

    /**
     * Outcome of loading content from a single provider.
     */
    private sealed class ProviderOutcome {
        data class Success(val rows: List<HomeRow>, val heroes: List<HeroItem>) : ProviderOutcome()
        object Empty : ProviderOutcome() // Provider succeeded but returned no content
        object Timeout : ProviderOutcome()
        data class Failure(val error: String) : ProviderOutcome()
    }

    /**
     * Result of home content loading with explicit success/failure states.
     */
    sealed class HomeLoadResult {
        enum class EmptyReason { NoExtensions, NoHomeProviders }
        data class Empty(val reason: EmptyReason) : HomeLoadResult()

        /**
         * All providers loaded successfully.
         */
        data class Success(
            val rows: List<HomeRow>,
            val heroes: List<HeroItem>,
            val providerCount: Int
        ) : HomeLoadResult()

        /**
         * Some providers loaded, others failed or timed out.
         */
        data class Partial(
            val rows: List<HomeRow>,
            val heroes: List<HeroItem>,
            val completedProviders: Int,
            val totalProviders: Int,
            val error: String?
        ) : HomeLoadResult()

        /**
         * Complete failure - no content loaded.
         */
        data class Failure(val error: String) : HomeLoadResult()
    }

    /**
     * Sanitize exception messages to remove potentially sensitive URLs.
     */
    private fun sanitizeExceptionMessage(message: String?): String {
        if (message == null) return "Unknown error"
        // Remove URLs (http/https)
        val urlPattern = Regex("https?://[^\\s]+")
        return message.replace(urlPattern, "[URL_REDACTED]")
    }

    /**
     * Optimized home content loading with parallel requests and bounded concurrency.
     * Loads from all providers with at most eight concurrent requests.
     * Each provider has a six-second timeout.
     * Returns explicit result type distinguishing success, partial, and failure states.
     */
    @Suppress("DEPRECATION_ERROR")
    suspend fun loadHomeContentOptimized(
        context: Context,
        providerLoader: () -> List<MainAPI> = { APIHolder.apis.toList() },
        installedExtensionCount: () -> Int = {
            PluginManager.getPluginsOnline().size + PluginManager.getPluginsLocal().size
        },
        onProgress: ((completed: Int, total: Int) -> Unit)? = null,
        onPartial: ((rows: List<HomeRow>, heroes: List<HeroItem>, completed: Int, total: Int) -> Unit)? = null,
    ): HomeLoadResult = kotlinx.coroutines.coroutineScope {
        val allRows = mutableListOf<HomeRow>()
        val allHeroes = mutableListOf<HeroItem>()
        var completedCount = 0
        var error: String? = null

        try {
            val registeredProviders = providerLoader()
            val providers = registeredProviders.filter { it.hasMainPage }
            android.util.Log.d("CinelabBridge", "loadHomeContentOptimized: ${providers.size} providers available")

            if (providers.isEmpty()) {
                val extensionCount = installedExtensionCount()
                val reason = when {
                    registeredProviders.isNotEmpty() -> HomeLoadResult.EmptyReason.NoHomeProviders
                    extensionCount == 0 -> HomeLoadResult.EmptyReason.NoExtensions
                    // Installed extensions without any registered providers can also mean
                    // initialization failed. Do not mislabel it as a Home capability issue.
                    else -> return@coroutineScope HomeLoadResult.Failure("No providers registered; check extension initialization")
                }
                return@coroutineScope HomeLoadResult.Empty(reason)
            }

            // Shared lock for progress counter synchronization
            val progressLock = Any()
            
            // Bound active provider requests; the timeout starts after acquiring a permit.
            val semaphore = Semaphore(8)
            
            // Load from all providers in parallel with bounded concurrency
            val deferredResults = providers.map { api ->
                async {
                    semaphore.withPermit {
                        val outcome = loadProviderHome(api)
                        currentCoroutineContext().ensureActive()
                        // Report progress as each provider completes
                        synchronized(progressLock) {
                            if (outcome is ProviderOutcome.Success) {
                                allRows.addAll(outcome.rows)
                                allHeroes.addAll(outcome.heroes)
                            }
                            completedCount++
                            onProgress?.invoke(completedCount, providers.size)
                            onPartial?.invoke(allRows.toList(), allHeroes.take(10), completedCount, providers.size)
                        }
                        outcome
                    }
                }
            }
            
            // Wait for all providers with overall timeout
            // On timeout, collect whatever has completed so far
            val outcomes = mutableListOf<ProviderOutcome>()
            val timedOut = try {
                withTimeoutOrNull(30_000L) {
                    deferredResults.awaitAll()
                } == null
            } catch (e: CancellationException) {
                throw e  // Propagate cancellation
            } catch (e: Exception) {
                error = sanitizeExceptionMessage(e.message)
                android.util.Log.w("CinelabBridge", "awaitAll failed: ${sanitizeExceptionMessage(e.message)}")
                true
            }
            
            if (timedOut) {
                error = "Timeout: only $completedCount of ${providers.size} providers completed"
                android.util.Log.w("CinelabBridge", "Overall timeout reached, collecting completed results")
                // Collect whatever completed before timeout
                deferredResults.forEach { deferred ->
                    if (deferred.isCompleted && !deferred.isCancelled) {
                        try {
                            outcomes.add(deferred.getCompleted())
                        } catch (e: CancellationException) {
                            // This is a child cancellation from timeout, not parent cancellation
                            outcomes.add(ProviderOutcome.Timeout)
                        } catch (e: Exception) {
                            android.util.Log.w("CinelabBridge", "Completed deferred failed: ${sanitizeExceptionMessage(e.message)}")
                            outcomes.add(ProviderOutcome.Failure(sanitizeExceptionMessage(e.message)))
                        }
                    } else {
                        deferred.cancel()
                        outcomes.add(ProviderOutcome.Timeout)
                    }
                }
            } else {
                // All completed successfully - awaitAll returned the list
                try {
                    val all = deferredResults.map { it.await() }
                    outcomes.addAll(all)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    error = sanitizeExceptionMessage(e.message)
                    android.util.Log.w("CinelabBridge", "Collecting results failed: ${sanitizeExceptionMessage(e.message)}")
                }
            }
            
            // Aggregate outcomes
            val successCount = outcomes.count { it is ProviderOutcome.Success }
            val emptyCount = outcomes.count { it is ProviderOutcome.Empty }
            val timeoutCount = outcomes.count { it is ProviderOutcome.Timeout }
            val failureCount = outcomes.count { it is ProviderOutcome.Failure }
            
            val completedProviders = successCount + emptyCount
            val allProvidersSucceeded = (successCount + emptyCount) == providers.size
            android.util.Log.d("CinelabBridge", "Optimized result: ${allRows.size} rows, ${allHeroes.size} heroes (success=$successCount, empty=$emptyCount, timeout=$timeoutCount, failure=$failureCount)")

            // Return appropriate result type based on outcomes
            return@coroutineScope when {
                // All providers succeeded (even if empty)
                allProvidersSucceeded -> {
                    HomeLoadResult.Success(
                        rows = allRows.toList(),
                        heroes = allHeroes.take(10),
                        providerCount = completedProviders
                    )
                }
                // No content loaded and some providers failed
                allRows.isEmpty() && allHeroes.isEmpty() -> {
                    HomeLoadResult.Failure(error ?: "No content loaded from ${providers.size} providers")
                }
                // Some content loaded but some providers failed
                timeoutCount > 0 || failureCount > 0 -> {
                    HomeLoadResult.Partial(
                        rows = allRows.toList(),
                        heroes = allHeroes.take(10),
                        completedProviders = completedProviders,
                        totalProviders = providers.size,
                        error = error ?: buildString {
                            if (timeoutCount > 0) append("$timeoutCount timed out")
                            if (timeoutCount > 0 && failureCount > 0) append(", ")
                            if (failureCount > 0) append("$failureCount failed")
                        }
                    )
                }
                // Fallback (should not reach here)
                else -> {
                    HomeLoadResult.Success(
                        rows = allRows.toList(),
                        heroes = allHeroes.take(10),
                        providerCount = completedProviders
                    )
                }
            }
        } catch (e: CancellationException) {
            throw e  // Propagate cancellation
        } catch (e: Exception) {
            val sanitizedError = sanitizeExceptionMessage(e.message)
            android.util.Log.w("CinelabBridge", "loadHomeContentOptimized failed: $sanitizedError")
            
            return@coroutineScope if (allRows.isEmpty() && allHeroes.isEmpty()) {
                HomeLoadResult.Failure(sanitizedError)
            } else {
                HomeLoadResult.Partial(
                    rows = allRows.toList(),
                    heroes = allHeroes.take(10),
                    completedProviders = completedCount,
                    totalProviders = APIHolder.apis.filter { it.hasMainPage }.size,
                    error = sanitizedError
                )
            }
        }
    }
    
    /**
     * Load home content from a single provider.
     * Returns explicit outcome: Success, Empty, Timeout, or Failure.
     */
    @Suppress("DEPRECATION_ERROR")
    private suspend fun loadProviderHome(api: MainAPI): ProviderOutcome {
        val rows = mutableListOf<HomeRow>()
        val heroes = mutableListOf<HeroItem>()
        
        try {
            android.util.Log.d("CinelabBridge", "Fetching: ${api.name}")
            val repo = APIRepository(api)
            val homeResp = withTimeoutOrNull(6_000L) {
                repo.getMainPage(1)
            }

            if (homeResp == null) {
                android.util.Log.w("CinelabBridge", "${api.name}: timeout")
                return ProviderOutcome.Timeout
            }

            if (homeResp is Resource.Success) {
                val pages = homeResp.value ?: return ProviderOutcome.Empty
                android.util.Log.d("CinelabBridge", "${api.name}: ${pages.size} pages")

                for (page in pages) {
                    if (page == null) continue
                    for (section in page.items) {
                        if (section == null) continue
                        val items = section.list.mapNotNull { sr ->
                            if (sr == null) null else PosterItem(
                                id = "${api.name}_${sr.url}",
                                title = sr.name,
                                posterUrl = sr.posterUrl,
                                typeLabel = sr.type?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
                                subtitle = api.name,
                                providerName = api.name,
                                providerUrl = sr.url,
                            )
                        }
                        if (items.isNotEmpty()) {
                            rows.add(HomeRow(
                                title = section.name,
                                providerName = api.name,
                                items = items,
                            ))
                        }
                        // Collect hero items (use posterUrl for both since backdropUrl not available)
                        if (heroes.size < 3) {
                            section.list.take(3 - heroes.size).forEach { sr ->
                                if (sr != null) {
                                    heroes.add(HeroItem(
                                        title = sr.name,
                                        backdropUrl = sr.posterUrl, // Use poster as backdrop
                                        posterUrl = sr.posterUrl,
                                        plot = null,
                                        year = null,
                                        rating = null,
                                        typeLabel = sr.type?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
                                        providerName = api.name,
                                        providerUrl = sr.url,
                                    ))
                                }
                            }
                        }
                    }
                }
                
                return if (rows.isEmpty() && heroes.isEmpty()) {
                    ProviderOutcome.Empty
                } else {
                    ProviderOutcome.Success(rows, heroes)
                }
            } else {
                android.util.Log.w("CinelabBridge", "${api.name}: failed response")
                return ProviderOutcome.Failure("Failed response")
            }
        } catch (e: CancellationException) {
            throw e  // Propagate cancellation
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "${api.name} error: ${sanitizeExceptionMessage(e.message)}")
            return ProviderOutcome.Failure(sanitizeExceptionMessage(e.message))
        }
    }

    // ═══════════ Search ═══════════

    @Suppress("DEPRECATION_ERROR")
    /**
     * Outcome of a multi-provider search.  Distinguishes "no matches" from
     * "some providers failed or timed out" so the UI can show an appropriate
     * status instead of a misleading "No results found."
     */
    sealed class SearchResult {
        /** All providers responded; [items] may be empty (genuine no-match). */
        data class Complete(val items: List<PosterItem>) : SearchResult()

        /** Some providers returned results, but others failed or timed out. */
        data class Partial(
            val items: List<PosterItem>,
            val failedProviderCount: Int,
        ) : SearchResult()

        /** The overall deadline was exceeded; [items] retains what was collected. */
        data class DeadlineExceeded(
            val items: List<PosterItem>,
        ) : SearchResult()

        /** A non-recoverable error prevented any search. */
        data class Error(val message: String) : SearchResult()
    }

    /**
     * Search all enabled providers concurrently with per-provider timeouts
     * and bounded parallelism.  Returns a [SearchResult] that distinguishes
     * genuine "no matches" from partial or failed searches.
     *
     * @param perProviderTimeoutMs deadline for each individual provider
     * @param maxConcurrent maximum providers searched in parallel
     */
    data class SearchProgress(val items: List<PosterItem>, val completed: Int, val total: Int)

    sealed class SearchEvent {
        data class Progress(val value: SearchProgress) : SearchEvent()
        data class Finished(val result: SearchResult) : SearchEvent()
    }

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    fun searchProvidersProgressively(context: Context, query: String): Flow<SearchEvent> = channelFlow {
        val result = searchAllProviders(context, query, onProgress = { trySend(SearchEvent.Progress(it)) })
        send(SearchEvent.Finished(result))
    }.flowOn(Dispatchers.IO)

    suspend fun searchAllProviders(
        context: Context,
        query: String,
        perProviderTimeoutMs: Long = 6_000L,
        maxConcurrent: Int = 8,
        providerLoader: () -> List<MainAPI> = { APIHolder.apis.toList() },
        onProgress: ((SearchProgress) -> Unit)? = null,
    ): SearchResult {
        if (query.isBlank()) return SearchResult.Complete(emptyList())

        val providers = providerLoader().filterNot { api ->
            try { isInteractiveSearchHost(api.mainUrl) } catch (_: Exception) { false }
        }
        if (providers.isEmpty()) return SearchResult.Complete(emptyList())

        val semaphore = Semaphore(maxConcurrent)

        return try {
            coroutineScope {
                data class ProviderResult(
                    val items: List<PosterItem>,
                    val timedOut: Boolean,
                    val failed: Boolean,
                )

                val progressLock = Any()
                val itemsSoFar = mutableListOf<PosterItem>()
                var completed = 0
                onProgress?.invoke(SearchProgress(emptyList(), 0, providers.size))
                val healthStore = com.cinelab.ui.sources.SourceHealthStore(context)
                val deferredResults = providers.map { api ->
                    async(Dispatchers.IO) {
                        var started = 0L
                        val result = semaphore.withPermit {
                            started = android.os.SystemClock.elapsedRealtime()
                            try {
                                val items = withTimeout(perProviderTimeoutMs) {
                                    val repo = APIRepository(api)
                                    val searchResp = kotlinx.coroutines.withContext(com.lagradost.cloudstream3.network.BackgroundSearchPolicy) {
                                        repo.search(query, 1)
                                    }
                                    if (searchResp is Resource.Success) {
                                        searchResp.value.items.mapNotNull { sr ->
                                            // Third-party plugins may violate Kotlin non-null contracts.
                                            val url = (sr.url as String?)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
                                            val title = (sr.name as String?)?.takeIf { it.isNotBlank() } ?: "Untitled"
                                            PosterItem(
                                                id = "${api.name}_$url",
                                                title = title,
                                                posterUrl = sr.posterUrl,
                                                typeLabel = sr.type?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
                                                providerName = api.name,
                                                providerUrl = url,
                                                year = when (sr) {
                                                    is com.lagradost.cloudstream3.MovieSearchResponse -> sr.year
                                                    is com.lagradost.cloudstream3.TvSeriesSearchResponse -> sr.year
                                                    is com.lagradost.cloudstream3.AnimeSearchResponse -> sr.year
                                                    else -> null
                                                }?.toString(),
                                            )
                                        }
                                    } else {
                                        throw IllegalStateException("Provider search returned an error")
                                    }
                                }
                                ProviderResult(items, timedOut = false, failed = false)
                            } catch (_: kotlinx.coroutines.TimeoutCancellationException) {
                                android.util.Log.w("CinelabBridge", "Search ${api.name} timed out after ${perProviderTimeoutMs}ms")
                                ProviderResult(emptyList(), timedOut = true, failed = false)
                            } catch (e: CancellationException) {
                                throw e // Propagate structured-concurrency cancellation
                            } catch (e: Exception) {
                                android.util.Log.w("CinelabBridge", "Search ${api.name} failed: ${sanitizeExceptionMessage(e.message)}")
                                ProviderResult(emptyList(), timedOut = false, failed = true)
                            }
                        }
                        currentCoroutineContext().ensureActive()
                        healthStore.record(api.name, !result.failed && !result.timedOut,
                            android.os.SystemClock.elapsedRealtime() - started)
                        synchronized(progressLock) {
                            itemsSoFar.addAll(result.items)
                            completed++
                            onProgress?.invoke(SearchProgress(itemsSoFar.toList(), completed, providers.size))
                        }
                        result
                    }
                }

                val results = deferredResults.awaitAll()
                val allItems = synchronized(progressLock) { itemsSoFar.toList() }
                val failedCount = results.count { it.timedOut || it.failed }

                when {
                    failedCount == 0 -> SearchResult.Complete(allItems)
                    allItems.isEmpty() && failedCount > 0 ->
                        SearchResult.Partial(allItems, failedCount)
                    else ->
                        SearchResult.Partial(allItems, failedCount)
                }
            }
        } catch (e: CancellationException) {
            throw e // Never swallow structured-concurrency cancellation
        } catch (e: Exception) {
            SearchResult.Error(sanitizeExceptionMessage(e.message) ?: "Search failed")
        }
    }

    // ═══════════ Detail / Playback ═══════════

    @Suppress("DEPRECATION_ERROR")
    suspend fun loadDetail(
        context: Context,
        providerName: String,
        providerUrl: String,
    ): DetailData? {
        try {
            val api = APIHolder.apis.firstOrNull { it.name == providerName }
                ?: return null.also { android.util.Log.w("CinelabBridge", "Provider not found: $providerName") }
            val repo = APIRepository(api)
            val resp = repo.load(providerUrl)
            if (resp is Resource.Success) {
                val lr = resp.value
                
                // Extract episodes for series — handle both TvSeriesLoadResponse and AnimeLoadResponse
                @Suppress("DEPRECATION_ERROR")
                val seasons = when (lr) {
                    is TvSeriesLoadResponse -> {
                        lr.episodes
                            .groupBy { it.season ?: 1 }
                            .toSortedMap()
                            .map { (seasonNum, eps) ->
                                SeasonData(
                                    name = "Season $seasonNum",
                                    episodes = eps.sortedBy { it.episode ?: 0 }.map { ep ->
                                        EpisodeData(
                                            number = ep.episode ?: 0,
                                            title = ep.name,
                                            isWatched = false, // TODO: Check resume state when API available
                                            url = ep.data,
                                        )
                                    }
                                )
                            }
                    }
                    is AnimeLoadResponse -> {
                        // AnimeLoadResponse has episodes as Map<EpisodeIndexer, List<ResultEpisode>>
                        lr.episodes.entries
                            .groupBy { it.key.id }
                            .toSortedMap()
                            .map { (dubIndex, entries) ->
                                val dubLabel = if (dubIndex == 0) "Episodes" else "Dub"
                                val allEps = entries.flatMap { it.value }
                                SeasonData(
                                    name = dubLabel,
                                    episodes = allEps.sortedBy { it.episode ?: 0 }.map { ep ->
                                        EpisodeData(
                                            number = ep.episode ?: 0,
                                            title = ep.name,
                                            isWatched = false, // TODO: Check resume state when API available
                                            url = ep.data,
                                        )
                                    }
                                )
                            }
                    }
                    else -> emptyList()
                }

                // Extract recommendations from the response
                val recommendations = lr.recommendations?.mapNotNull { rec ->
                    if (rec != null) {
                        PosterItem(
                            id = "rec_${rec.apiName}_${rec.url}",
                            title = rec.name,
                            posterUrl = rec.posterUrl,
                            typeLabel = rec.type?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
                            providerName = rec.apiName,
                            providerUrl = rec.url,
                        )
                    } else null
                } ?: emptyList()

                return DetailData(
                    title = lr.name,
                    backdropUrl = lr.backgroundPosterUrl ?: lr.posterUrl,
                    posterUrl = lr.posterUrl,
                    year = lr.year?.toString(),
                    duration = lr.duration?.let { "${it}m" },
                    contentRating = null,
                    score = null,
                    typeLabel = lr.type.name.lowercase().replaceFirstChar { it.uppercase() },
                    plot = lr.plot,
                    tags = lr.tags ?: emptyList(),
                    cast = lr.actors?.map { DetailActorData(it.actor.name, it.roleString, it.actor.image) } ?: emptyList(),
                    seasons = seasons,
                    recommendations = recommendations,
                    imdbId = lr.getImdbId(), tmdbId = lr.getTMDbId(), malId = lr.getMalId(),
                    tvdbId = lr.syncData["tvdb"] ?: lr.syncData["tvdb_id"],
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Detail load failed: ${sanitizeExceptionMessage(e.message)}")
        }
        return null
    }

    /**
     * Launch the existing MainActivity with a data URI so it processes the navigation.
     * MainActivity requires dataString to be non-null to handle the intent.
     */
    fun playTitle(context: Context, providerName: String, providerUrl: String) {
        val intent = Intent(context, com.cinelab.ui.player.CinelabPlayerActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
            data = Uri.parse("cloudstreamplayer://${Uri.encode(providerUrl)}?name=${Uri.encode(providerName)}")
        }
        context.startActivity(intent)
    }

    /**
     * Data class representing a subtitle track.
     */
    data class SubtitleTrack(
        val url: String,
        val language: String,
        val headers: Map<String, String>?,
    )

    /**
     * Data class representing a fully extracted video link with all metadata.
     */
    data class ExtractedLink(
        val url: String,
        val name: String,
        val referer: String,
        val quality: Int,
        val headers: Map<String, String>,
        val type: String,
        val subtitles: List<SubtitleTrack> = emptyList(),
    )

    /**
     * Extract video links for a specific episode with full metadata preservation.
     * Use this when you already have episode data (e.g., from a detail page).
     * @param providerName The provider name
     * @param episodeData The episode's data field (from Episode.data, not a URL)
     */
    @Suppress("DEPRECATION_ERROR")
    suspend fun extractEpisodeLinks(
        providerName: String,
        episodeData: String,
    ): List<ExtractedLink>? {
        return try {
            val api = APIHolder.apis.firstOrNull { it.name == providerName }
                ?: return null.also { android.util.Log.w("CinelabBridge", "Provider not found: $providerName") }
            
            val repo = APIRepository(api)
            val links = mutableListOf<com.lagradost.cloudstream3.utils.ExtractorLink>()
            val subtitles = mutableListOf<SubtitleTrack>()
            
            android.util.Log.d("CinelabBridge", "Extracting episode links directly from episode data")
            
            // Call loadLinks directly with episode data (no need to call repo.load)
            repo.loadLinks(
                episodeData,
                isCasting = false,
                subtitleCallback = { subtitleFile ->
                    android.util.Log.d("CinelabBridge", "Got subtitle: count=${subtitles.size + 1}")
                    subtitles.add(SubtitleTrack(
                        url = subtitleFile.url,
                        language = subtitleFile.lang,
                        headers = subtitleFile.headers,
                    ))
                },
                callback = { link -> 
                    android.util.Log.d("CinelabBridge", "Got link: count=${links.size + 1} q=${link.quality} type=${link.type}")
                    links.add(link) 
                }
            )
            
            android.util.Log.d("CinelabBridge", "Extracted ${links.size} links, ${subtitles.size} subtitles for episode")
            
            if (links.isEmpty()) return null

            // Convert to ExtractedLink preserving ALL metadata
            links.map { link ->
                ExtractedLink(
                    url = link.url,
                    name = link.name,
                    referer = link.referer,
                    quality = link.quality,
                    headers = link.headers,
                    type = link.type.name,
                    subtitles = subtitles.toList(),
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.e("CinelabBridge", "Episode extraction failed: ${e.javaClass.simpleName}")
            null
        }
    }

    /**
     * Extract video links from a provider with full metadata preservation.
     * Returns all available links so the player can offer source switching.
     * Does NOT strip headers, referer, or any other metadata.
     * For movies, pass the detail page URL. For episodes, use extractEpisodeLinks instead.
     */
    @Suppress("DEPRECATION_ERROR")
    suspend fun extractVideoLinks(
        providerName: String,
        providerUrl: String,
    ): List<ExtractedLink>? {
        return try {
            val api = APIHolder.apis.firstOrNull { it.name == providerName }
                ?: return null.also { android.util.Log.w("CinelabBridge", "Provider not found: $providerName") }
            
            val repo = APIRepository(api)
            val resp = repo.load(providerUrl)
            if (resp !is Resource.Success) {
                android.util.Log.w("CinelabBridge", "Failed to load: [REDACTED]")
                return null
            }

            val lr = resp.value
            val links = mutableListOf<com.lagradost.cloudstream3.utils.ExtractorLink>()
            val subtitles = mutableListOf<SubtitleTrack>()
            
            android.util.Log.d("CinelabBridge", "LoadResponse type: ${lr::class.simpleName}")
            
            // Determine the correct data URL to pass to loadLinks.
            // MovieLoadResponse.dataUrl is the actual stream page URL; .url is the page URL.
            val dataUrl: String = when (lr) {
                is com.lagradost.cloudstream3.MovieLoadResponse -> {
                    // dataUrl is the URL to pass to loadLinks; url is the detail page
                    lr.dataUrl ?: lr.url
                }
                is TvSeriesLoadResponse -> {
                    lr.episodes.firstOrNull()?.data?.toString() ?: return null
                }
                is AnimeLoadResponse -> {
                    lr.episodes.values.firstOrNull()?.firstOrNull()?.data?.toString() ?: return null
                }
                else -> return null
            }
            
            android.util.Log.d("CinelabBridge", "Calling loadLinks with dataUrl: [REDACTED]")
            
            repo.loadLinks(
                dataUrl,
                isCasting = false,
                subtitleCallback = { subtitleFile ->
                    android.util.Log.d("CinelabBridge", "Got subtitle: count=${subtitles.size + 1}")
                    subtitles.add(SubtitleTrack(
                        url = subtitleFile.url,
                        language = subtitleFile.lang,
                        headers = subtitleFile.headers,
                    ))
                },
                callback = { link -> 
                    android.util.Log.d("CinelabBridge", "Got link: count=${links.size + 1} q=${link.quality} type=${link.type}")
                    links.add(link) 
                }
            )
            
            android.util.Log.d("CinelabBridge", "Extracted ${links.size} links, ${subtitles.size} subtitles for $providerName")
            
            if (links.isEmpty()) return null

            // Convert to ExtractedLink preserving ALL metadata
            links.map { link ->
                ExtractedLink(
                    url = link.url,
                    name = link.name,
                    referer = link.referer,
                    quality = link.quality,
                    headers = link.headers,
                    type = link.type.name,
                    subtitles = subtitles.toList(),
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.e("CinelabBridge", "Link extraction failed: ${e.javaClass.simpleName}")
            null
        }
    }

    /**
     * @deprecated Use extractVideoLinks() instead. This method strips critical metadata.
     */
    @Deprecated("Use extractVideoLinks() - this method strips headers, referer, and subtitles")
    @Suppress("DEPRECATION_ERROR")
    suspend fun extractVideoUrl(
        providerName: String,
        providerUrl: String,
    ): String? {
        val links = extractVideoLinks(providerName, providerUrl) ?: return null
        return links.maxByOrNull { it.quality }?.url ?: links.firstOrNull()?.url
    }

    // ═══════════ Library ═══════════

    suspend fun loadLibrary(context: Context): List<PosterItem> {
        return try {
            val favorites = com.lagradost.cloudstream3.utils.DataStoreHelper.getAllFavorites()
            favorites.map { fav ->
                PosterItem(
                    id = "fav_${fav.apiName}_${fav.url}",
                    title = fav.name,
                    posterUrl = fav.posterUrl,
                    typeLabel = fav.type?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
                    providerName = fav.apiName,
                    providerUrl = fav.url,
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Library load failed: ${sanitizeExceptionMessage(e.message)}")
            throw IllegalStateException("Unable to load bookmarks", e)
        }
    }

    /**
     * Clear all library data: bookmarks (favorites) and continue watching (resume state).
     * This persists — data won't return on next screen load.
     */
    fun clearLibrary(): Boolean {
        return try {
            // Clear all favorites
            val favorites = com.lagradost.cloudstream3.utils.DataStoreHelper.getAllFavorites()
            favorites.forEach { fav ->
                com.lagradost.cloudstream3.utils.DataStoreHelper.removeFavoritesData(fav.id)
            }
            // Keep named lists, but remove memberships for the cleared bookmarks.
            val appContext = com.lagradost.cloudstream3.CloudStreamApp.context ?: return false
            com.cinelab.ui.collections.CollectionStore(appContext).clearMemberships()
            // Clear all resume watching state (position/duration + last watched)
            com.lagradost.cloudstream3.utils.DataStoreHelper.deleteAllResumeStateIds()
            // Clear the separate continue watching metadata cache
            try {
                val cwKeys = com.lagradost.cloudstream3.CloudStreamApp.getKeys(CONTINUE_WATCHING_CACHE)
                cwKeys?.forEach { key ->
                    com.lagradost.cloudstream3.CloudStreamApp.removeKey(CONTINUE_WATCHING_CACHE, key)
                }
            } catch (_: Exception) { return false }
            true
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Clear library failed: ${sanitizeExceptionMessage(e.message)}")
            false
        }
    }

    /**
     * Metadata stored separately from downloads so continue watching items
     * never appear in the Downloads screen and vice versa.
     */
    @kotlinx.serialization.Serializable
    data class ContinueWatchingEntry(
        val title: String,
        val posterUrl: String?,
        val typeLabel: String?,
        val providerName: String,
        val providerUrl: String,
        val timestamp: Long,
        val parentUrl: String? = null,
        val isEpisode: Boolean? = null,
    )

    private const val CONTINUE_WATCHING_CACHE = "cinelab_continue_watching_cache"

    suspend fun loadContinueWatching(context: Context): List<PosterItem> {
        return try {
            // Read resume state IDs from the existing backend (setLastWatched)
            val resumeWatching: List<com.lagradost.cloudstream3.utils.downloader.DownloadObjects.ResumeWatching> =
                withContext(Dispatchers.IO) {
                    com.lagradost.cloudstream3.utils.DataStoreHelper.getAllResumeStateIds()
                        ?.mapNotNull { id -> com.lagradost.cloudstream3.utils.DataStoreHelper.getLastWatched(id) }
                        ?.sortedBy { -it.updateTime }
                } ?: return emptyList()

            val bookmarks = com.lagradost.cloudstream3.utils.DataStoreHelper.getAllFavorites()
            resumeWatching.mapNotNull { resume ->
                // Read title/poster from our SEPARATE cache (not DOWNLOAD_HEADER_CACHE)
                val cached = with(com.lagradost.cloudstream3.utils.DataStore) {
                    context.getKey<ContinueWatchingEntry>(
                        CONTINUE_WATCHING_CACHE,
                        resume.parentId.toString(),
                    )
                }
                val entry = cached ?: run {
                    // Older versions used download headers for resume metadata. Read them
                    // without writing to (or deleting from) either download cache.
                    val legacy = with(com.lagradost.cloudstream3.utils.DataStore) {
                        context.getKey<com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadHeaderCached>(
                            com.lagradost.cloudstream3.utils.DOWNLOAD_HEADER_CACHE, resume.parentId.toString()
                        ) ?: context.getKey<com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadHeaderCached>(
                            com.lagradost.cloudstream3.utils.DOWNLOAD_HEADER_CACHE_BACKUP, resume.parentId.toString()
                        )
                    } ?: return@mapNotNull null
                    ContinueWatchingEntry(
                        title = legacy.name,
                        posterUrl = legacy.poster,
                        typeLabel = legacy.type.name.lowercase().replaceFirstChar { it.uppercase() },
                        providerName = legacy.apiName,
                        providerUrl = legacy.url,
                        timestamp = resume.updateTime,
                    )
                }

                val watchPos = com.lagradost.cloudstream3.utils.DataStoreHelper.getViewPos(resume.episodeId)

                PosterItem(
                    id = "resume_${resume.parentId}",
                    title = entry.title,
                    posterUrl = entry.posterUrl?.takeIf { it.isNotBlank() } ?: bookmarks.firstOrNull {
                        it.apiName == entry.providerName && it.url == (entry.parentUrl ?: entry.providerUrl)
                    }?.posterUrl,
                    typeLabel = entry.typeLabel,
                    providerName = entry.providerName,
                    providerUrl = entry.providerUrl,
                    resumeIsEpisode = entry.isEpisode ?: (entry.typeLabel.equals("Series", ignoreCase = true) && cached != null),
                    resumeParentUrl = entry.parentUrl,
                    canResumeDirectly = cached != null || resume.episodeId == resume.parentId,
                    progressFraction = watchPos?.takeIf { it.duration > 0L }?.let {
                        (it.position.toFloat() / it.duration.toFloat()).coerceIn(0f, 1f)
                    },
                )
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Continue watching load failed: ${sanitizeExceptionMessage(e.message)}")
            throw IllegalStateException("Unable to load progress", e)
        }
    }

    // ═══════════ Downloads ═══════════

    /**
     * Load all downloads from the download header cache.
     */
    fun loadDownloads(context: Context): List<DownloadInfo> {
        return try {
            val keys = with(com.lagradost.cloudstream3.utils.DataStore) {
                context.getKeys(com.lagradost.cloudstream3.utils.DOWNLOAD_HEADER_CACHE)
            }
            val headers = keys.mapNotNull { key ->
                with(com.lagradost.cloudstream3.utils.DataStore) {
                    context.getKey<
                        com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadHeaderCached
                    >(key)
                }
            }
            val episodes = with(com.lagradost.cloudstream3.utils.DataStore) {
                context.getKeys(com.lagradost.cloudstream3.utils.DOWNLOAD_EPISODE_CACHE)
                    .mapNotNull { key ->
                        context.getKey<com.lagradost.cloudstream3.utils.downloader.DownloadObjects.DownloadEpisodeCached>(key)
                    }.distinctBy { it.id }
            }.groupBy { it.parentId }
            headers.flatMap { header ->
                val children = episodes[header.id].orEmpty()
                if (children.isEmpty()) {
                    // Preserve headers for legacy Continue Watching, but suppress
                    // an orphan explicitly removed from the downloads manager.
                    if (com.lagradost.cloudstream3.utils.downloader.DownloadRemovalStore.isHidden(context, header.id)) emptyList()
                    else listOf(DownloadInfo(header.id.toString(), header.name, header.apiName, header.poster,
                        header.type.name.lowercase().replaceFirstChar { it.uppercase() }, "Unknown"))
                } else children.map { episode ->
                    val manager = com.lagradost.cloudstream3.utils.downloader.VideoDownloadManager
                    val info = manager.getDownloadFileInfo(context, episode.id)
                    val complete = com.lagradost.cloudstream3.utils.downloader.DownloadCompletion.playableUri(context, episode.id, info) != null
                    val status = manager.downloadStatus[episode.id]
                    val statusLabel = if (complete) "Done" else when (status?.name) {
                        "IsDone" -> "Unknown"
                        "IsPending" -> "Queued"
                        "IsDownloading" -> "Downloading"
                        "IsPaused" -> "Paused"
                        "IsFailed" -> "Failed"
                        "IsStopped" -> "Stopped"
                        else -> "Unknown"
                    }
                    DownloadInfo(
                        id = episode.id.toString(),
                        name = episode.name?.takeIf { it.isNotBlank() }?.let { "${header.name} · $it" } ?: header.name,
                        apiName = header.apiName,
                        posterUrl = episode.poster ?: header.poster,
                        typeLabel = header.type.name.lowercase().replaceFirstChar { it.uppercase() },
                        statusText = statusLabel,
                        isVerifiedComplete = complete,
                    )
                }
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Load downloads failed: ${sanitizeExceptionMessage(e.message)}")
            throw IllegalStateException("Unable to load downloads", e)
        }
    }

    // ═══════════ Extensions ═══════════

    suspend fun getInstalledPlugins(): List<PluginInfo> {
        return try {
            val online = (PluginManager.getPluginsOnline() + PluginManager.getPluginsLocal()).distinctBy { it.filePath }
            
            // Build a map of internalName -> iconUrl from repository data
            val iconMap = mutableMapOf<String, String?>()
            val repoNameMap = mutableMapOf<String, String>()
            try {
                val repos = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepositories()
                for (repo in repos) {
                    val repoData = com.lagradost.cloudstream3.ui.settings.extensions.RepositoryData(
                        name = repo.name,
                        url = repo.url
                    )
                    val plugins = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepoPlugins(repoData)
                    plugins?.forEach { wrapper ->
                        val sitePlugin = wrapper.plugin
                        iconMap[sitePlugin.internalName] = sitePlugin.iconUrl
                        repoNameMap[sitePlugin.internalName] = repo.name
                    }
                }
            } catch (e: Exception) {
                android.util.Log.w("CinelabBridge", "Failed to build icon map: ${e.message}")
            }
            
            online.map { data ->
                PluginInfo(
                    name = data.internalName,
                    version = data.version.toString(),
                    description = null,
                    iconUrl = iconMap[data.internalName],
                    repoName = repoNameMap[data.internalName] ?: "Repository",
                    isEnabled = PluginManager.isPluginEnabled(com.lagradost.cloudstream3.CloudStreamApp.context ?: return emptyList(), data.filePath),
                    filePath = data.filePath,
                )
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Plugin list failed: ${e.message}")
            emptyList()
        }
    }

    /**
     * Bridge is online when plugins are loaded (not in safe mode).
     * An installation with no plugins is still "online" — it just has no content.
     */
    fun isBridgeOnline(): Boolean {
        return try {
            !PluginManager.isSafeMode()
        } catch (e: Exception) {
            false
        }
    }

    fun getPluginCount(): Int {
        return try {
            PluginManager.getPluginsOnline().size
        } catch (e: Exception) {
            0
        }
    }

    /**
     * Reload all plugins (hot reload).
     */
    suspend fun reloadPlugins(activity: android.app.Activity): Boolean = try {
        PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_manuallyReloadAndUpdatePlugins(activity)
        true
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        android.util.Log.w("CinelabBridge", "Plugin reload failed: ${sanitizeExceptionMessage(e.message)}")
        false
    }

    suspend fun updateAllPlugins(activity: android.app.Activity): Boolean = reloadPlugins(activity)

    /**
     * Toggle a plugin enabled/disabled.
     * Returns the new enabled state, or null if toggle failed.
     */
    suspend fun togglePlugin(filePath: String, currentlyEnabled: Boolean): Boolean? {
        return try {
            val context = com.lagradost.cloudstream3.CloudStreamApp.context ?: return null
            val enabled = !currentlyEnabled
            if (PluginManager.setPluginEnabled(context, filePath, enabled)) enabled else null
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Toggle plugin failed: ${sanitizeExceptionMessage(e.message)}")
            null
        }
    }

    /**
     * Remove a plugin by file path.
     */
    suspend fun removePlugin(filePath: String): Boolean {
        return try {
            val file = java.io.File(filePath)
            PluginManager.deletePlugin(file)
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Plugin remove failed: ${e.message}")
            false
        }
    }

    /**
     * Add a repository from URL or shortcode.
     * Supports: https:// URLs, cloudstreamrepo:// URIs, cutt.ly shortcodes, !py.md shortcodes.
     * Returns a Pair(success, message) for detailed feedback.
     */
    suspend fun addRepository(url: String): Pair<Boolean, String> {
        return try {
            val trimmed = url.trim()

            // Step 1: Resolve shortcodes / cloudstreamrepo:// URIs into real URLs
            val resolvedUrl = com.lagradost.cloudstream3.plugins.RepositoryManager.parseRepoUrl(trimmed)
            if (resolvedUrl.isNullOrBlank()) {
                // If the input looks like a URL, use it directly
                val fallbackUrl = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                    trimmed
                } else {
                    return Pair(false, "Could not resolve shortcode. Use a full https:// URL instead.")
                }
                android.util.Log.w("CinelabBridge", "parseRepoUrl returned null, trying URL directly: [REDACTED]")
                return addRepositoryDirect(fallbackUrl)
            }

            addRepositoryDirect(resolvedUrl)
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Add repository failed: ${e.message}")
            Pair(false, "Error: ${e.message ?: "Unknown error"}")
        }
    }

    private suspend fun addRepositoryDirect(url: String): Pair<Boolean, String> {
        return try {
            // Fetch and parse the repository manifest
            val repo = com.lagradost.cloudstream3.plugins.RepositoryManager.parseRepository(url)
            if (repo == null) {
                return Pair(false, "No repository found at this URL. Make sure it points to a valid repository JSON.")
            }

            // Store using the resolved URL
            val repoData = com.lagradost.cloudstream3.ui.settings.extensions.RepositoryData(
                iconUrl = repo.iconUrl,
                name = repo.name,
                url = url,
                description = repo.description,
            )
            com.lagradost.cloudstream3.plugins.RepositoryManager.addRepository(repoData)

            // Verify the repo was actually stored
            val stored = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepositories()
            val found = stored.any { it.url == url }
            if (found) {
                Pair(true, "Added \"${repo.name}\" — switch to Repositories tab to see it")
            } else {
                android.util.Log.w("CinelabBridge", "Repo add succeeded but not found in storage!")
                Pair(true, "Added \"${repo.name}\" (restart app if not visible in Repositories tab)")
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Add repo direct failed: ${e.message}")
            Pair(false, "Failed to fetch repository: ${e.message ?: "Network error"}")
        }
    }

    /**
     * Get all installed repositories.
     */
    fun getRepositories(): List<RepoInfo> {
        return try {
            com.lagradost.cloudstream3.plugins.RepositoryManager.getRepositories().map { repo ->
                RepoInfo(
                    url = repo.url,
                    name = repo.name,
                    description = repo.description,
                )
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Get repositories failed: ${e.message}")
            emptyList()
        }
    }

    /**
     * Get available plugins from a specific repository.
     */
    suspend fun getRepoAvailablePlugins(repoUrl: String): List<RepoPluginInfo> {
        return try {
            val repos = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepositories()
            val target = repos.firstOrNull { it.url == repoUrl } ?: return emptyList()
            val repoData = com.lagradost.cloudstream3.ui.settings.extensions.RepositoryData(
                name = target.name,
                url = target.url
            )
            val plugins = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepoPlugins(repoData)
            plugins?.map { wrapper ->
                RepoPluginInfo(
                    name = wrapper.plugin.name,
                    internalName = wrapper.plugin.internalName,
                    version = wrapper.plugin.version,
                    url = wrapper.plugin.url,
                    description = wrapper.plugin.description,
                    iconUrl = wrapper.plugin.iconUrl,
                )
            } ?: emptyList()
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Get repo plugins failed: ${e.message}")
            emptyList()
        }
    }

    /**
     * Download all plugins from a specific repository.
     * Returns the number of plugins successfully downloaded.
     */
    suspend fun downloadAllPluginsFromRepo(context: Context, activity: android.app.Activity, repoUrl: String): Int {
        return try {
            val repos = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepositories()
            val target = repos.firstOrNull { it.url == repoUrl } ?: return 0
            val repoData = com.lagradost.cloudstream3.ui.settings.extensions.RepositoryData(
                name = target.name,
                url = target.url
            )
            val plugins = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepoPlugins(repoData) ?: return 0
            
            var downloaded = 0
            for (wrapper in plugins) {
                try {
                    val sitePlugin = wrapper.plugin
                    if (sitePlugin.url.isBlank()) continue
                    
                    val success = com.lagradost.cloudstream3.plugins.PluginManager.downloadPlugin(
                        activity,
                        sitePlugin.url,
                        null, // pluginHash
                        sitePlugin.internalName,
                        repoUrl,
                        false // don't load yet, we'll reload all at the end
                    )
                    if (success) downloaded++
                } catch (e: Exception) {
                    android.util.Log.w("CinelabBridge", "Download plugin ${wrapper.plugin.name} failed: ${e.message}")
                }
            }
            
            // Reload all plugins after downloading
            if (downloaded > 0) {
                com.lagradost.cloudstream3.plugins.PluginManager.___DO_NOT_CALL_FROM_A_PLUGIN_manuallyReloadAndUpdatePlugins(activity)
            }
            
            downloaded
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Download all plugins failed: ${e.message}")
            0
        }
    }

    /**
     * Remove a repository and its downloaded plugins.
     */
    suspend fun removeRepository(context: Context, url: String): Boolean {
        return try {
            val repos = com.lagradost.cloudstream3.plugins.RepositoryManager.getRepositories()
            val target = repos.firstOrNull { it.url == url } ?: return false
            com.lagradost.cloudstream3.plugins.RepositoryManager.removeRepository(context, target)
            true
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Remove repository failed: ${e.message}")
            false
        }
    }

    // ═══════════ Library toggle ═══════════

    /**
     * Generate a stable ID for a title from its URL + provider.
     * Uses the same centralized function as the detail page to guarantee
     * bookmark consistency across home, detail, and library screens.
     */
    private fun generateTitleId(url: String, apiName: String): Int {
        return com.lagradost.cloudstream3.ui.result.getLoadResponseIdFromUrl(url, apiName)
    }

    /**
     * Check if a title is in the library (favorites).
     */
    fun isInLibrary(providerUrl: String, providerName: String): Boolean {
        return try {
            val id = generateTitleId(providerUrl, providerName)
            val favorites = com.lagradost.cloudstream3.utils.DataStoreHelper.getAllFavorites()
            favorites.any { it.id == id }
        } catch (e: Exception) {
            false
        }
    }

    /**
     * Explicit outcome of a library mutation.
     * Distinguishes success from removal from failure — the old Boolean
     * return (true = added, false = removed OR error) was ambiguous.
     */
    sealed class LibraryResult {
        /** Title was added to the library. */
        data object Added : LibraryResult()
        /** Title was removed from the library. */
        data object Removed : LibraryResult()
        /** The operation failed; [reason] is a human-safe description. */
        data class Error(val reason: String) : LibraryResult()
    }

    /**
     * Add a title to the library.
     * Returns [LibraryResult.Added] on success, [LibraryResult.Error] on failure.
     */
    fun addToLibrary(
        providerUrl: String,
        providerName: String,
        title: String,
        posterUrl: String?,
        typeLabel: String?,
    ): LibraryResult {
        return try {
            val id = generateTitleId(providerUrl, providerName)
            val type = when (typeLabel?.lowercase()) {
                "movie" -> com.lagradost.cloudstream3.TvType.Movie
                "series", "tvseries" -> com.lagradost.cloudstream3.TvType.TvSeries
                "anime" -> com.lagradost.cloudstream3.TvType.Anime
                else -> null
            }
            val favData = com.lagradost.cloudstream3.utils.DataStoreHelper.FavoritesData(
                favoritesTime = System.currentTimeMillis(),
                id = id,
                latestUpdatedTime = System.currentTimeMillis(),
                name = title,
                url = providerUrl,
                apiName = providerName,
                type = type,
                posterUrl = posterUrl,
                year = null,
            )
            com.lagradost.cloudstream3.utils.DataStoreHelper.setFavoritesData(id, favData)
            LibraryResult.Added
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Add to library failed: ${sanitizeExceptionMessage(e.message)}")
            LibraryResult.Error("Could not add to library")
        }
    }

    /**
     * Remove a title from the library.
     * Returns [LibraryResult.Removed] on success, [LibraryResult.Error] on failure.
     */
    fun removeFromLibrary(
        providerUrl: String,
        providerName: String,
    ): LibraryResult {
        return try {
            val id = generateTitleId(providerUrl, providerName)
            com.lagradost.cloudstream3.utils.DataStoreHelper.removeFavoritesData(id)
            val context = com.lagradost.cloudstream3.CloudStreamApp.context
                ?: return LibraryResult.Error("Bookmark removed, but list cleanup failed")
            try {
                com.cinelab.ui.collections.CollectionStore(context).removeTitleFromAll(
                    com.cinelab.ui.collections.CollectionTitle(providerName, providerUrl)
                )
            } catch (_: Exception) {
                return LibraryResult.Error("Bookmark removed, but list cleanup failed")
            }
            LibraryResult.Removed
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Remove from library failed: ${sanitizeExceptionMessage(e.message)}")
            LibraryResult.Error("Could not remove from library")
        }
    }

    /**
     * Toggle a title in/out of the library.
     * Returns [LibraryResult.Added] or [LibraryResult.Removed] on success,
     * [LibraryResult.Error] on failure.
     */
    fun toggleLibrary(
        providerUrl: String,
        providerName: String,
        title: String,
        posterUrl: String?,
        typeLabel: String?,
    ): LibraryResult {
        return try {
            val id = generateTitleId(providerUrl, providerName)
            val favorites = com.lagradost.cloudstream3.utils.DataStoreHelper.getAllFavorites()
            val existing = favorites.firstOrNull { it.id == id }

            if (existing != null) {
                removeFromLibrary(providerUrl, providerName)
            } else {
                addToLibrary(providerUrl, providerName, title, posterUrl, typeLabel)
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Toggle library failed: ${sanitizeExceptionMessage(e.message)}")
            LibraryResult.Error("Could not update library")
        }
    }

    // ═══════════ Continue Watching ═══════════

    /**
     * Save watch progress for a title so it appears in Continue Watching.
     *
     * Stores position/duration and resume state in account-scoped storage,
     * with title and poster metadata in a separate continue-watching cache.
     * Download headers are never written here.
     *
     * @param providerUrl   The URL that identifies this title (movie URL or episode URL)
     * @param providerName  The provider name
     * @param title         Display title
     * @param posterUrl     Poster image URL
     * @param typeLabel     Content type ("Movie", "Series", "Anime")
     * @param positionMs    Current playback position in milliseconds
     * @param durationMs    Total duration in milliseconds
     * @param parentId      Optional parent series ID (for episodes). If null, derived from providerUrl.
     * @param episodeNumber Optional episode number (for series)
     * @param seasonNumber  Optional season number (for series)
     */
    @Synchronized
    fun saveWatchProgress(
        providerUrl: String,
        providerName: String,
        title: String,
        posterUrl: String?,
        typeLabel: String?,
        positionMs: Long,
        durationMs: Long,
        parentId: Int? = null,
        episodeNumber: Int? = null,
        seasonNumber: Int? = null,
        parentUrl: String? = null,
        isEpisode: Boolean = false,
    ) {
        try {
            if (providerUrl.isBlank() || providerName.isBlank() || positionMs <= 0L) return
            val contentId = generateTitleId(providerUrl, providerName)
            val seriesId = parentId ?: parentUrl?.takeIf { isEpisode && it.isNotBlank() }?.let { generateTitleId(it, providerName) } ?: contentId

            // Preserve positions even for short or unknown-duration streams without changing legacy player policy.
            com.lagradost.cloudstream3.CloudStreamApp.setKey(
                "${com.lagradost.cloudstream3.utils.DataStoreHelper.currentAccount}/${com.lagradost.cloudstream3.utils.VIDEO_POS_DUR}",
                contentId.toString(), com.lagradost.cloudstream3.utils.DataStoreHelper.PosDur(positionMs, durationMs.coerceAtLeast(0L))
            )

            // Store resume metadata (used by getResumeWatching for the list)
            com.lagradost.cloudstream3.utils.DataStoreHelper.setLastWatched(
                parentId = seriesId,
                episodeId = contentId,
                episode = episodeNumber,
                season = seasonNumber,
            )

            // Store title/poster in a SEPARATE continue watching cache.
            // We do NOT write to DOWNLOAD_HEADER_CACHE to avoid making played
            // items appear in the Downloads screen or overwriting real download
            // metadata.
            val existing = com.lagradost.cloudstream3.CloudStreamApp.getKey<ContinueWatchingEntry>(CONTINUE_WATCHING_CACHE, seriesId.toString())
            val cwEntry = ContinueWatchingEntry(
                title = title,
                posterUrl = posterUrl?.takeIf { it.isNotBlank() } ?: existing?.posterUrl,
                typeLabel = typeLabel,
                providerName = providerName,
                providerUrl = providerUrl,
                timestamp = System.currentTimeMillis(),
                parentUrl = parentUrl?.takeIf { it.isNotBlank() } ?: existing?.parentUrl,
                isEpisode = isEpisode,
            )
            com.lagradost.cloudstream3.CloudStreamApp.setKey(
                CONTINUE_WATCHING_CACHE,
                seriesId.toString(),
                cwEntry,
            )
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Save watch progress failed: ${sanitizeExceptionMessage(e.message)}")
        }
    }

    /**
     * Get saved watch progress for a title.
     * Returns a Pair of (positionMs, durationMs) or null if no progress saved.
     */
    fun getWatchProgress(providerUrl: String, providerName: String): Pair<Long, Long>? {
        return try {
            val contentId = generateTitleId(providerUrl, providerName)
            val posDur = com.lagradost.cloudstream3.utils.DataStoreHelper.getViewPos(contentId)
            posDur?.let { Pair(it.position, it.duration) }
        } catch (e: Exception) {
            null
        }
    }

    // ═══════════ Settings ═══════════

    /**
     * Read a boolean preference using the SAME mechanism as the existing backend.
     * The existing code uses PreferenceManager.getDefaultSharedPreferences.
     */
    fun getPref(context: Context, key: String, default: Boolean): Boolean {
        return PreferenceManager.getDefaultSharedPreferences(context)
            .getBoolean(key, default)
    }

    fun setPref(context: Context, key: String, value: Boolean) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putBoolean(key, value)
            .apply()
    }

    fun getPrefString(context: Context, key: String, default: String): String {
        return PreferenceManager.getDefaultSharedPreferences(context)
            .getString(key, default) ?: default
    }

    fun setPrefString(context: Context, key: String, value: String) {
        PreferenceManager.getDefaultSharedPreferences(context)
            .edit()
            .putString(key, value)
            .apply()
    }

    /**
     * Read/write boolean preferences using CloudStreamApp.getKey/setKey store.
     * This is DIFFERENT from SharedPreferences — used by RepositoryManager for jsDelivr proxy.
     */
    fun getKeyBool(context: Context, key: String, default: Boolean): Boolean {
        return try {
            com.lagradost.cloudstream3.CloudStreamApp.getKey(key, default) ?: default
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "getKey failed: ${e.message}")
            default
        }
    }

    fun setKeyBool(context: Context, key: String, value: Boolean) {
        try {
            com.lagradost.cloudstream3.CloudStreamApp.setKey(key, value)
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "setKey failed: ${e.message}")
        }
    }

    /**
     * Compare two semantic version strings (e.g., "1.0.42" vs "1.0.43").
     * Returns: negative if v1 < v2, 0 if equal, positive if v1 > v2
     */
    fun compareVersions(v1: String, v2: String): Int {
        val parts1 = v1.removePrefix("v").split(".").mapNotNull { it.toIntOrNull() }
        val parts2 = v2.removePrefix("v").split(".").mapNotNull { it.toIntOrNull() }
        val maxLen = maxOf(parts1.size, parts2.size)
        for (i in 0 until maxLen) {
            val p1 = parts1.getOrElse(i) { 0 }
            val p2 = parts2.getOrElse(i) { 0 }
            if (p1 != p2) return p1 - p2
        }
        return 0
    }

    /**
     * Get the current app version name.
     */
    fun getAppVersion(context: Context): String {
        return try {
            val pInfo = context.packageManager.getPackageInfo(context.packageName, 0)
            pInfo.versionName ?: "1.0.0"
        } catch (e: Exception) {
            "1.0.0"
        }
    }
}

data class PluginInfo(
    val name: String,
    val version: String,
    val description: String?,
    val iconUrl: String?,
    val repoName: String,
    var isEnabled: Boolean,
    val filePath: String,
)

data class RepoInfo(
    val url: String,
    val name: String,
    val description: String?,
)

data class RepoPluginInfo(
    val name: String,
    val internalName: String,
    val version: Int,
    val url: String,
    val description: String?,
    val iconUrl: String?,
)

data class DownloadInfo(
    val id: String,
    val name: String,
    val apiName: String,
    val posterUrl: String?,
    val typeLabel: String?,
    val statusText: String,
    val isVerifiedComplete: Boolean = false,
)
