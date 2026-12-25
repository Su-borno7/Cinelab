package com.cinelab.ui.collections

import android.content.Context
import com.cinelab.ui.components.PosterItem
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class CollectionStoreTest {
    private val context: Context get() = RuntimeEnvironment.getApplication()
    @Before fun reset() { context.getSharedPreferences("cinelab_collections", Context.MODE_PRIVATE).edit().clear().commit() }

    @Test fun crudAndMembershipPersistAcrossInstances() {
        val store = CollectionStore(context)
        val list = store.create("  Favourites  ")
        val title = CollectionTitle("provider:a", "https://example.test/a?x=1")
        store.setMembership(list.id, title, true)
        store.setMembership(list.id, title, true)
        store.rename(list.id, "Films")
        assertEquals(TitleCollection(list.id, "Films", setOf(title)), CollectionStore(context).all().single())
        store.setMembership(list.id, title, false)
        assertTrue(store.all().single().titles.isEmpty())
        store.delete(list.id)
        assertTrue(CollectionStore(context).all().isEmpty())
    }

    @Test fun invalidNamesAndMissingIdsDoNotModifyData() {
        val store = CollectionStore(context)
        val list = store.create("Movies")
        for (action in listOf<() -> Unit>({ store.create("movies") }, { store.create("  ") }, { store.rename(list.id, "x".repeat(81)) }, { store.delete("missing") })) {
            try { action(); fail("Should reject invalid operation") } catch (_: IllegalArgumentException) { }
        }
        assertEquals(listOf(list), store.all())
    }

    @Test fun filterPreservesBookmarkOrderAndDistinguishesProvider() {
        val a = PosterItem("a", "A", null, providerName = "p1", providerUrl = "url")
        val b = PosterItem("b", "B", null, providerName = "p2", providerUrl = "url")
        val c = PosterItem("c", "C", null, providerName = "p1", providerUrl = "other")
        val bookmarks = listOf(a, b, c)
        val list = TitleCollection("id", "List", setOf(CollectionTitle("p1", "other"), CollectionTitle("p1", "url")))
        assertEquals(bookmarks, filterBookmarks(bookmarks, null))
        assertEquals(listOf(a, c), filterBookmarks(bookmarks, list))
        assertTrue(filterBookmarks(bookmarks, list.copy(titles = emptySet())).isEmpty())
    }
    @Test fun malformedSavedDataIsNotOverwritten() {
        val prefs = context.getSharedPreferences("cinelab_collections", Context.MODE_PRIVATE)
        prefs.edit().putString("lists", "not json").commit()
        try { CollectionStore(context).create("New"); fail("Should not overwrite malformed data") }
        catch (_: org.json.JSONException) { }
        assertEquals("not json", prefs.getString("lists", null))
    }

    @Test fun clearingMembershipsPreservesLists() {
        val store = CollectionStore(context)
        val a = store.create("One")
        val b = store.create("Two")
        val title = CollectionTitle("provider", "url")
        store.setMembership(a.id, title, true)
        store.setMembership(b.id, title, true)
        store.clearMemberships()
        assertEquals(listOf(a, b), CollectionStore(context).all())
    }

}
