package com.cinelab.ui.collections

import android.content.Context
import com.cinelab.ui.components.PosterItem
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Provider and URL are kept separately to avoid delimiter and hash collisions. */
data class CollectionTitle(val provider: String, val url: String)
data class TitleCollection(val id: String, val name: String, val titles: Set<CollectionTitle>)

/** Collections are separate from bookmarks: deleting a list never deletes a bookmark. */
class CollectionStore(context: Context) {
    private val preferences = context.applicationContext.getSharedPreferences("cinelab_collections", Context.MODE_PRIVATE)

    fun all(): List<TitleCollection> = synchronized(lock) { read() }

    fun create(name: String): TitleCollection = synchronized(lock) {
        val collections = read()
        val normalized = validateName(name, collections)
        val created = TitleCollection(UUID.randomUUID().toString(), normalized, emptySet())
        write(collections + created)
        created
    }

    fun rename(id: String, name: String) = synchronized(lock) {
        val collections = read()
        require(collections.any { it.id == id }) { "List no longer exists" }
        val normalized = validateName(name, collections.filterNot { it.id == id })
        write(collections.map { if (it.id == id) it.copy(name = normalized) else it })
    }

    fun delete(id: String) = synchronized(lock) {
        val collections = read()
        require(collections.any { it.id == id }) { "List no longer exists" }
        write(collections.filterNot { it.id == id })
    }

    fun setMembership(id: String, title: CollectionTitle, member: Boolean) = synchronized(lock) {
        require(title.provider.isNotBlank() && title.url.isNotBlank()) { "Title has no provider or URL" }
        val collections = read()
        require(collections.any { it.id == id }) { "List no longer exists" }
        write(collections.map {
            if (it.id != id) it else it.copy(titles = if (member) it.titles + title else it.titles - title)
        })
    }

    fun removeTitleFromAll(title: CollectionTitle) = synchronized(lock) {
        val collections = read()
        if (collections.any { title in it.titles }) {
            write(collections.map { it.copy(titles = it.titles - title) })
        }
    }

    fun clearMemberships() = synchronized(lock) {
        val collections = read()
        if (collections.any { it.titles.isNotEmpty() }) {
            write(collections.map { it.copy(titles = emptySet()) })
        }
    }

    private fun validateName(name: String, existing: List<TitleCollection>): String {
        val value = name.trim()
        require(value.isNotEmpty() && value.length <= 80) { "Enter a name between 1 and 80 characters" }
        require(existing.none { it.name.equals(value, ignoreCase = true) }) { "A list with this name already exists" }
        return value
    }

    private fun read(): List<TitleCollection> {
        val raw = preferences.getString("lists", null) ?: return emptyList()
        // Do not overwrite invalid data with an empty list on a subsequent mutation.
        val array = JSONArray(raw)
        return (0 until array.length()).map { index ->
            val item = array.getJSONObject(index)
            val titles = item.getJSONArray("titles")
            TitleCollection(item.getString("id"), item.getString("name"),
                (0 until titles.length()).map { i ->
                    val title = titles.getJSONObject(i)
                    CollectionTitle(title.getString("provider"), title.getString("url"))
                }.toSet())
        }
    }

    private fun write(collections: List<TitleCollection>) {
        val array = JSONArray()
        collections.forEach { list ->
            val titles = JSONArray()
            list.titles.forEach { title ->
                titles.put(JSONObject().put("provider", title.provider).put("url", title.url))
            }
            array.put(JSONObject().put("id", list.id).put("name", list.name).put("titles", titles))
        }
        check(preferences.edit().putString("lists", array.toString()).commit()) { "Could not save lists" }
    }

    companion object { private val lock = Any() }
}

/** Filter existing bookmarks, preserving their order and excluding unavailable metadata. */
fun filterBookmarks(bookmarks: List<PosterItem>, collection: TitleCollection?): List<PosterItem> =
    if (collection == null) bookmarks else bookmarks.filter {
        it.providerName != null && it.providerUrl != null &&
            CollectionTitle(it.providerName, it.providerUrl) in collection.titles
    }
