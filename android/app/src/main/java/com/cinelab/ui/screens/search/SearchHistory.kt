package com.cinelab.ui.screens.search

import android.content.Context
import org.json.JSONArray

/** Recent searches are private to the app and never contain provider responses. */
class SearchHistory(context: Context) {
    private val preferences = context.applicationContext.getSharedPreferences("cinelab_search_history", Context.MODE_PRIVATE)

    fun entries(): List<String> = try {
        val json = JSONArray(preferences.getString("queries", "[]"))
        (0 until json.length()).mapNotNull { json.optString(it).takeIf(String::isNotBlank) }
    } catch (_: Exception) { emptyList() }

    fun add(query: String): List<String> {
        val value = query.trim()
        if (value.length < 3) return entries()
        return save((listOf(value) + entries().filterNot { it.equals(value, ignoreCase = true) }).take(20))
    }

    fun remove(query: String): List<String> = save(entries().filterNot { it == query })
    fun clear(): List<String> = save(emptyList())

    private fun save(items: List<String>): List<String> {
        preferences.edit().putString("queries", JSONArray(items).toString()).apply()
        return items
    }
}
