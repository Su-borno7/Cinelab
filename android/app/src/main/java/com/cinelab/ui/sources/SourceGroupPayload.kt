package com.cinelab.ui.sources

import com.cinelab.ui.components.PosterItem
import org.json.JSONArray
import org.json.JSONObject

internal const val SOURCE_GROUP_STATE = "cinelab_source_group"
internal const val SOURCE_TRIED_STATE = "cinelab_source_tried"
internal const val SOURCE_SEASON_STATE = "cinelab_source_season"
internal const val SOURCE_EPISODE_STATE = "cinelab_source_episode"

/** Small saved-state payload scoped to this navigation entry, not a global URL cache. */
internal fun SearchSourceGroup.toPayload(): String {
    val list = JSONArray()
    sources.take(30).forEach { item ->
        if (!item.providerName.isNullOrBlank() && !item.providerUrl.isNullOrBlank()) {
            list.put(JSONObject().put("name", item.providerName).put("url", item.providerUrl))
        }
    }
    return JSONObject().put("title", key.title).put("year", key.year).put("type", key.type).put("sources", list).toString()
}

internal data class ProviderSource(val name: String, val url: String)
internal data class SourceGroupPayload(val key: TitleKey, val sources: List<ProviderSource>)
internal fun parseSourceGroup(value: String?): SourceGroupPayload? = try {
    if (value.isNullOrBlank() || value.length > 100_000) null else {
        val obj = JSONObject(value)
        val array = obj.getJSONArray("sources")
        val sources = (0 until minOf(array.length(), 30)).mapNotNull { index ->
            val entry = array.optJSONObject(index) ?: return@mapNotNull null
            val name = entry.optString("name")
            val url = entry.optString("url")
            if (name.isBlank() || url.isBlank()) null else ProviderSource(name, url)
        }.distinctBy { it.name }
        SourceGroupPayload(TitleKey(obj.getString("title"), obj.optString("year"), obj.optString("type")), sources)
            .takeIf { it.sources.isNotEmpty() }
    }
} catch (_: Exception) { null }
