package com.cinelab.ui.sources

import android.content.Context
import org.json.JSONObject

internal data class SourceHealth(val successes: Int = 0, val failures: Int = 0, val latencyMs: Long? = null) {
    // Bayesian prior keeps one lucky or unlucky observation from dominating forever.
    val score: Double get() = (successes.toDouble() + 1.0) / (successes.toDouble() + failures.toDouble() + 2.0)
    fun record(success: Boolean, latency: Long): SourceHealth {
        val elapsed = latency.coerceIn(0L, 120_000L)
        return copy(successes = if (success) (successes.coerceIn(0, 999_999) + 1) else successes,
            failures = if (!success) (failures.coerceIn(0, 999_999) + 1) else failures,
            latencyMs = if (latencyMs == null) elapsed else (latencyMs * 3 + elapsed) / 4)
    }
}

/** Preferred source leads, then measured health, then latency; stable input order breaks ties. */
internal fun <T> rankSources(sources: List<T>, provider: (T) -> String, health: (String) -> SourceHealth, preferred: String?): List<T> {
    // Snapshot each provider once so concurrent search completions cannot change
    // comparator results midway through sorting a progressive update.
    val snapshot = mutableMapOf<String, SourceHealth>()
    val ranked = sources.map { source ->
        val name = provider(source)
        Triple(source, name, snapshot.getOrPut(name) { health(name) })
    }
    return ranked.sortedWith(compareByDescending<Triple<T, String, SourceHealth>> { it.second == preferred }
        .thenByDescending { it.third.score }
        .thenBy { it.third.latencyMs ?: Long.MAX_VALUE }).map { it.first }
}

internal class SourceHealthStore(context: Context) {
    private val preferences = context.applicationContext.getSharedPreferences("cinelab_source_health", Context.MODE_PRIVATE)

    fun health(provider: String): SourceHealth = synchronized(lock) {
        val obj = runCatching { JSONObject(preferences.getString("health", "{}") ?: "{}") }.getOrElse { JSONObject() }
        val value = obj.optJSONObject(provider) ?: return@synchronized SourceHealth()
        SourceHealth(value.optInt("ok", 0).coerceIn(0, 1_000_000), value.optInt("fail", 0).coerceIn(0, 1_000_000),
            if (value.has("latency")) value.optLong("latency").coerceIn(0, 120_000) else null)
    }

    fun record(provider: String, success: Boolean, latencyMs: Long) = synchronized(lock) {
        if (provider.isBlank()) return@synchronized
        val value = health(provider).record(success, latencyMs)
        val all = runCatching { JSONObject(preferences.getString("health", "{}") ?: "{}") }.getOrElse { JSONObject() }
        all.put(provider, JSONObject().put("ok", value.successes).put("fail", value.failures).put("latency", value.latencyMs))
        preferences.edit().putString("health", all.toString()).apply()
    }

    fun preferred(key: TitleKey): String? = synchronized(lock) {
        val values = runCatching { JSONObject(preferences.getString("preferred", "{}") ?: "{}") }.getOrElse { JSONObject() }
        values.optString(key.preferenceKey(), "").takeIf { it.isNotBlank() }
    }

    fun remember(key: TitleKey, provider: String) = synchronized(lock) {
        if (provider.isBlank()) return@synchronized
        val values = runCatching { JSONObject(preferences.getString("preferred", "{}") ?: "{}") }.getOrElse { JSONObject() }
        values.put(key.preferenceKey(), provider)
        preferences.edit().putString("preferred", values.toString()).apply()
    }

    companion object { private val lock = Any() }
}
