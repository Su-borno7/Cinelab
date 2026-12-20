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

    suspend fun loadHomeContent(context: Context): Pair<List<HomeRow>, List<HeroItem>> {
        // TODO: Implement actual home content loading
        // The API types use deprecated constructors with ERROR level
        // which prevents property access. Return empty for now.
        return Pair(emptyList(), emptyList())
    }

    // ═══════════ Search ═══════════

    suspend fun searchAllProviders(
        context: Context,
        query: String,
    ): List<PosterItem> {
        // TODO: Implement actual search
        // The API types use deprecated constructors with ERROR level
        // which prevents property access. Return empty for now.
        return emptyList()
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
