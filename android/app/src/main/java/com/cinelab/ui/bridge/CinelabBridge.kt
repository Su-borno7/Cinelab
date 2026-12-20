package com.cinelab.ui.bridge

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.mutableStateListOf
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.CloudStreamApp
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.ui.APIRepository
import com.lagradost.cloudstream3.utils.DataStore
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.SearchResponse
import com.lagradost.cloudstream3.LoadResponse
import com.lagradost.cloudstream3.MainAPI
import com.cinelab.ui.components.PosterItem
import com.cinelab.ui.screens.home.HeroItem
import com.cinelab.ui.screens.home.HomeRow

/**
 * Bridge between the new Compose UI and the existing CloudStream3 backend.
 * Connects screens to the extension system, data stores, and player.
 */
object CinelabBridge {

    // ═══════════ Home ═══════════

    /**
     * Load home rows from all enabled providers that support main page.
     * Returns rows of poster items for each provider's home sections.
     */
    suspend fun loadHomeContent(context: Context): Pair<List<HomeRow>, List<HeroItem>> {
        val rows = mutableListOf<HomeRow>()
        val heroes = mutableListOf<HeroItem>()

        val providers = APIHolder.apis.filter { api ->
            api.hasMainPage && isProviderEnabled(context, api)
        }

        for (api in providers) {
            try {
                val repo = APIRepository(api)
                val homeResp = repo.getMainPage(1)
                if (homeResp is Resource.Success) {
                    val page = homeResp.value
                    for (section in page) {
                        val items = section.items.map { sr ->
                            PosterItem(
                                id = "${api.name}_${sr.url}",
                                title = sr.name,
                                posterUrl = sr.posterUrl,
                                typeLabel = sr.type?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
                                subtitle = sr.posterUrl?.let { api.name },
                                providerName = api.name,
                                providerUrl = sr.url,
                            )
                        }
                        if (items.isNotEmpty()) {
                            rows.add(HomeRow(
                                title = section.title,
                                providerName = api.name,
                                items = items,
                            ))
                        }
                    }

                    // Collect hero items from first few results
                    val firstSection = page.firstOrNull()?.items?.take(5)
                    firstSection?.forEach { sr ->
                        heroes.add(HeroItem(
                            title = sr.name,
                            backdropUrl = sr.backgroundPosterUrl ?: sr.posterUrl,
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
            } catch (e: Exception) {
                // Provider failed — skip it gracefully
                android.util.Log.w("CinelabBridge", "Provider ${api.name} failed: ${e.message}")
            }
        }

        return Pair(rows, heroes)
    }

    // ═══════════ Search ═══════════

    /**
     * Search across all enabled providers.
     */
    suspend fun searchAllProviders(
        context: Context,
        query: String,
    ): List<PosterItem> {
        val results = mutableListOf<PosterItem>()
        if (query.isBlank()) return results

        val providers = APIHolder.apis.filter { api ->
            isProviderEnabled(context, api)
        }

        for (api in providers) {
            try {
                val repo = APIRepository(api)
                val searchResp = repo.search(query, 1)
                if (searchResp is Resource.Success) {
                    searchResp.value.items.forEach { sr ->
                        results.add(PosterItem(
                            id = "${api.name}_${sr.url}",
                            title = sr.name,
                            posterUrl = sr.posterUrl,
                            typeLabel = sr.type?.name?.lowercase()?.replaceFirstChar { it.uppercase() },
                            providerName = api.name,
                            providerUrl = sr.url,
                        ))
                    }
                }
            } catch (e: Exception) {
                android.util.Log.w("CinelabBridge", "Search ${api.name} failed: ${e.message}")
            }
        }

        return results
    }

    // ═══════════ Detail / Playback ═══════════

    /**
     * Load detail data for a title from a specific provider.
     */
    suspend fun loadDetail(
        context: Context,
        providerName: String,
        providerUrl: String,
    ): LoadResponse? {
        val api = APIHolder.apis.firstOrNull { it.name == providerName } ?: return null
        val repo = APIRepository(api)
        val resp = repo.load(providerUrl)
        return if (resp is Resource.Success) resp.value else null
    }

    /**
     * Launch the existing player for a title — delegates to the proven
     * Fragment-based player (GeneratorPlayer) via the existing navigation.
     */
    fun playTitle(context: Context, providerName: String, providerUrl: String) {
        // Launch the existing MainActivity which handles the full playback flow
        // (detail → source resolution → GeneratorPlayer with ExoPlayer)
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            // Pass the provider and URL so the existing navigation can pick it up
            putExtra("apiName", providerName)
            putExtra("url", providerUrl)
            data = Uri.parse("cloudstreamplayer://${Uri.encode(providerUrl)}?name=${Uri.encode(providerName)}")
        }
        context.startActivity(intent)
    }

    /**
     * Open the existing detail screen for a title — delegates to the proven
     * Fragment-based ResultFragmentPhone which loads data, shows episodes,
     * cast, recommendations, and launches the player.
     */
    fun openDetail(context: Context, providerName: String, providerUrl: String) {
        // Use the existing deep link scheme to open the detail screen
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra("apiName", providerName)
            putExtra("url", providerUrl)
        }
        context.startActivity(intent)
    }

    // ═══════════ Library ═══════════

    /**
     * Load bookmarked titles from the local data store.
     */
    fun loadLibrary(context: Context): List<PosterItem> {
        val items = mutableListOf<PosterItem>()
        try {
            val keys = DataStore.getKeys(context, "bookmarked")
            keys?.forEach { key ->
                val data = DataStore.getKey<String>(context, key)
                if (data != null) {
                    // Parse the stored bookmark data
                    items.add(PosterItem(
                        id = key,
                        title = key.substringAfterLast("_"),
                        posterUrl = null,
                        providerName = key.substringBefore("_"),
                        providerUrl = key,
                    ))
                }
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Library load failed: ${e.message}")
        }
        return items
    }

    /**
     * Load continue watching entries from the local data store.
     */
    fun loadContinueWatching(context: Context): List<PosterItem> {
        val items = mutableListOf<PosterItem>()
        try {
            val keys = DataStore.getKeys(context, "watchPos")
            keys?.forEach { key ->
                val data = DataStore.getKey<String>(context, key)
                if (data != null) {
                    items.add(PosterItem(
                        id = key,
                        title = key.substringAfterLast("/"),
                        posterUrl = null,
                        progressFraction = 0.3f, // Placeholder — real progress from watchPos
                        providerUrl = key,
                    ))
                }
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Continue watching load failed: ${e.message}")
        }
        return items
    }

    // ═══════════ Extensions ═══════════

    /**
     * Get the list of installed plugins from PluginManager.
     */
    fun getInstalledPlugins(): List<PluginInfo> {
        return try {
            PluginManager.getPluginsOnline().map { data ->
                PluginInfo(
                    name = data.internalName,
                    version = data.version.toString(),
                    description = null,
                    iconUrl = null,
                    repoName = data.repositoryName ?: "Unknown",
                    isEnabled = !data.isDisabled,
                    filePath = data.filePath,
                )
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Plugin list failed: ${e.message}")
            emptyList()
        }
    }

    /**
     * Check if the extension bridge is online (plugins loaded).
     */
    fun isBridgeOnline(): Boolean {
        return !PluginManager.isSafeMode() && PluginManager.getPluginsOnline().isNotEmpty()
    }

    /**
     * Toggle a plugin's enabled state.
     */
    suspend fun togglePlugin(context: Context, filePath: String, enable: Boolean) {
        try {
            if (enable) {
                PluginManager.enablePlugin(context, filePath)
            } else {
                PluginManager.disablePlugin(context, filePath)
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Toggle plugin failed: ${e.message}")
        }
    }

    // ═══════════ Settings ═══════════

    /**
     * Read a preference value.
     */
    fun getPref(context: Context, key: String, default: Boolean): Boolean {
        return PreferenceManager.getDefaultSharedPreferences(context)
            .getBoolean(key, default)
    }

    /**
     * Write a preference value.
     */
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

    fun getPrefInt(context: Context, key: String, default: Int): Int {
        return PreferenceManager.getDefaultSharedPreferences(context)
            .getString(key, default.toString())?.toIntOrNull() ?: default
    }

    fun setPrefInt(context: Context, key: String, value: Int) {
        setPrefString(context, key, value.toString())
    }

    // ═══════════ Helpers ═══════════

    private fun isProviderEnabled(context: Context, api: MainAPI): Boolean {
        return try {
            val enabled = PreferenceManager.getDefaultSharedPreferences(context)
                .getStringSet("provider_lang_selection", null)
            enabled == null || api.name in enabled || true // Default: all enabled
        } catch (e: Exception) {
            true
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
