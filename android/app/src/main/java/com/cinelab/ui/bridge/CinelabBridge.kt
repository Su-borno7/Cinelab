package com.cinelab.ui.bridge

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.LoadResponse
import com.lagradost.cloudstream3.MainActivity
import com.lagradost.cloudstream3.MainAPI
import com.lagradost.cloudstream3.mvvm.Resource
import com.lagradost.cloudstream3.plugins.PluginManager
import com.lagradost.cloudstream3.ui.APIRepository
import com.lagradost.cloudstream3.utils.DataStore
import com.cinelab.ui.components.PosterItem
import com.cinelab.ui.screens.home.HeroItem
import com.cinelab.ui.screens.home.HomeRow

/**
 * Bridge between the new Compose UI and the existing CloudStream3 backend.
 * Connects screens to the extension system, data stores, and player.
 */
object CinelabBridge {

    // ═══════════ Home ═══════════

    @Suppress("DEPRECATION_ERROR")
    suspend fun loadHomeContent(context: Context): Pair<List<HomeRow>, List<HeroItem>> {
        val rows = mutableListOf<HomeRow>()
        val heroes = mutableListOf<HeroItem>()

        try {
            val providers = APIHolder.apis.filter { api ->
                api.hasMainPage && isProviderEnabled(context, api)
            }

            for (api in providers) {
                try {
                    val repo = APIRepository(api)
                    val homeResp = repo.getMainPage(1)
                    if (homeResp is Resource.Success) {
                        @Suppress("DEPRECATION_ERROR")
                        val homePage = homeResp.value
                        @Suppress("DEPRECATION_ERROR")
                        val sections = homePage.items
                        for (section in sections) {
                            @Suppress("DEPRECATION_ERROR")
                            val searchItems = section.list
                            val items = searchItems.map { sr ->
                                @Suppress("DEPRECATION_ERROR")
                                PosterItem(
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
                        }

                        // Collect hero items from first section
                        @Suppress("DEPRECATION_ERROR")
                        val firstSection = sections.firstOrNull()?.list?.take(5)
                        firstSection?.forEach { sr ->
                            @Suppress("DEPRECATION_ERROR")
                            heroes.add(HeroItem(
                                title = sr.name,
                                backdropUrl = sr.posterUrl,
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
                    android.util.Log.w("CinelabBridge", "Provider ${api.name} failed: ${e.message}")
                }
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Home load failed: ${e.message}")
        }

        return Pair(rows, heroes)
    }

    // ═══════════ Search ═══════════

    @Suppress("DEPRECATION_ERROR")
    suspend fun searchAllProviders(
        context: Context,
        query: String,
    ): List<PosterItem> {
        val results = mutableListOf<PosterItem>()
        if (query.isBlank()) return results

        try {
            val providers = APIHolder.apis.filter { api ->
                isProviderEnabled(context, api)
            }

            for (api in providers) {
                try {
                    val repo = APIRepository(api)
                    val searchResp = repo.search(query, 1)
                    if (searchResp is Resource.Success) {
                        @Suppress("DEPRECATION_ERROR")
                        val items = searchResp.value.items
                        items.forEach { sr ->
                            @Suppress("DEPRECATION_ERROR")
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
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Search failed: ${e.message}")
        }

        return results
    }

    // ═══════════ Detail / Playback ═══════════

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
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("apiName", providerName)
            putExtra("url", providerUrl)
            data = Uri.parse("cloudstreamplayer://${Uri.encode(providerUrl)}?name=${Uri.encode(providerName)}")
        }
        context.startActivity(intent)
    }

    /**
     * Open the existing detail screen for a title.
     */
    fun openDetail(context: Context, providerName: String, providerUrl: String) {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
            putExtra("apiName", providerName)
            putExtra("url", providerUrl)
        }
        context.startActivity(intent)
    }

    // ═══════════ Library ═══════════

    fun loadLibrary(context: Context): List<PosterItem> {
        val items = mutableListOf<PosterItem>()
        try {
            val keys = DataStore.getKeys(context, "bookmarked")
            keys?.forEach { key ->
                val data = DataStore.getKey<String>(context, key)
                if (data != null) {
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
                        progressFraction = 0.3f,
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

    fun isBridgeOnline(): Boolean {
        return try {
            !PluginManager.isSafeMode() && PluginManager.getPluginsOnline().isNotEmpty()
        } catch (e: Exception) {
            false
        }
    }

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

    // ═══════════ Helpers ═══════════

    private fun isProviderEnabled(context: Context, api: MainAPI): Boolean {
        return try {
            val enabled = PreferenceManager.getDefaultSharedPreferences(context)
                .getStringSet("provider_lang_selection", null)
            enabled == null || api.name in enabled || true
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
