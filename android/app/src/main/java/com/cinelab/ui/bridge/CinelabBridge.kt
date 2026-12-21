package com.cinelab.ui.bridge

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.preference.PreferenceManager
import com.lagradost.cloudstream3.APIHolder
import com.lagradost.cloudstream3.HomePageList
import com.lagradost.cloudstream3.LoadResponse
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

/**
 * Bridge between the new Compose UI and the existing CloudStream3 backend.
 */
object CinelabBridge {

    // ═══════════ Home ═══════════

    @Suppress("DEPRECATION_ERROR")
    suspend fun loadHomeContent(context: Context): Pair<List<HomeRow>, List<HeroItem>> {
        val rows = mutableListOf<HomeRow>()
        val heroes = mutableListOf<HeroItem>()

        try {
            val providers = APIHolder.apis.filter { it.hasMainPage }

            for (api in providers) {
                try {
                    val repo = APIRepository(api)
                    // getMainPage returns Resource<List<HomePageResponse?>>
                    val homeResp = repo.getMainPage(1)
                    if (homeResp is Resource.Success) {
                        val pages = homeResp.value
                        for (page in pages) {
                            if (page == null) continue
                            for (section in page.items) {
                                if (section == null) continue
                                val items = section.list.map { sr ->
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
                                // Collect hero items from first section
                                if (heroes.size < 5) {
                                    section.list.take(5).forEach { sr ->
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
                            }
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
            val providers = APIHolder.apis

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
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Search failed: ${e.message}")
        }

        return results
    }

    // ═══════════ Detail / Playback ═══════════

    @Suppress("DEPRECATION_ERROR")
    suspend fun loadDetail(
        context: Context,
        providerName: String,
        providerUrl: String,
    ): DetailData? {
        try {
            val api = APIHolder.apis.firstOrNull { it.name == providerName } ?: return null
            val repo = APIRepository(api)
            val resp = repo.load(providerUrl)
            if (resp is Resource.Success) {
                val lr = resp.value
                // Extract episodes for series — TvSeriesLoadResponse has a flat
                // list of Episode objects with season/episode numbers.
                @Suppress("DEPRECATION_ERROR")
                val seasons = if (lr is TvSeriesLoadResponse) {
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
                                        isWatched = false,
                                        url = ep.data,
                                    )
                                }
                            )
                        }
                } else emptyList()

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
                    recommendations = emptyList(),
                )
            }
        } catch (e: Exception) {
            android.util.Log.w("CinelabBridge", "Detail load failed: ${e.message}")
        }
        return null
    }

    /**
     * Launch the existing MainActivity with a data URI so it processes the navigation.
     * MainActivity requires dataString to be non-null to handle the intent.
     */
    fun playTitle(context: Context, providerName: String, providerUrl: String) {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            data = Uri.parse("cloudstreamplayer://${Uri.encode(providerUrl)}?name=${Uri.encode(providerName)}")
        }
        context.startActivity(intent)
    }

    fun openDetail(context: Context, providerName: String, providerUrl: String) {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK
            data = Uri.parse("cloudstreamplayer://${Uri.encode(providerUrl)}?name=${Uri.encode(providerName)}")
        }
        context.startActivity(intent)
    }

    // ═══════════ Library ═══════════

    fun loadLibrary(context: Context): List<PosterItem> {
        // Library uses CloudStreamApp.getKey/setKey which requires a Context
        // from the Application. Return empty for now — the existing Fragment-based
        // library screen is accessible via the old MainActivity.
        return emptyList()
    }

    fun loadContinueWatching(context: Context): List<PosterItem> {
        return emptyList()
    }

    // ═══════════ Extensions ═══════════

    fun getInstalledPlugins(): List<PluginInfo> {
        return try {
            val online = PluginManager.getPluginsOnline()
            online.map { data ->
                PluginInfo(
                    name = data.internalName,
                    version = data.version.toString(),
                    description = null,
                    iconUrl = null,
                    repoName = "Repository",
                    isEnabled = data.isOnline,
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
